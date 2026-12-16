"""Мониторинг: снимки онлайна и нагрузки раз в минуту + сводка для панели.

Онлайн — открытые сокеты из presence.py (память процесса или Redis, когда api
работает несколькими процессами). Сэмплер — поток в процессе api, его
запускает sux_chat/asgi.py; при нескольких процессах снимок за минуту пишет
тот, кто первым занял отметку в кэше (Django cache, в Redis общий). В другом
процессе (manage.py shell, migrate) сэмплер не стартует.

Нагрузку читаем из /proc: loadavg, stat и meminfo в контейнере показывают
хост целиком (они не изолированы), а диск — корень, это тот же раздел хоста.

Всё, что можно посчитать задним числом (регистрации, сообщения, кто писал по
дням, звонки), считаем из базы и историю не храним. Хранятся только снимки,
которые иначе не восстановить: онлайн, сокеты, CPU, память.
"""
import logging
import os
import shutil
import threading
import time
from datetime import timedelta

from django.db import close_old_connections, connection
from django.utils import timezone

logger = logging.getLogger(__name__)

SAMPLE_EVERY = 60          # секунд между снимками
KEEP_DAYS = 120            # снимки старше — удаляем
_started = False
_start_lock = threading.Lock()
_t0 = time.time()          # когда поднялся процесс daphne


# ── система ──────────────────────────────────────────────────────────────────

def _cpu_times():
    try:
        with open("/proc/stat") as f:
            parts = [int(x) for x in f.readline().split()[1:]]
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        return sum(parts), idle
    except Exception:
        return None


def _cpu_pct(prev, cur):
    if not prev or not cur:
        return None
    total, idle = cur[0] - prev[0], cur[1] - prev[1]
    return round(100.0 * (total - idle) / total, 1) if total > 0 else None


def loadavg():
    try:
        with open("/proc/loadavg") as f:
            a = f.read().split()
        return [float(a[0]), float(a[1]), float(a[2])]
    except Exception:
        return None


def meminfo():
    """(занято, всего) в байтах; занято = всего − доступно."""
    try:
        vals = {}
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                vals[k] = int(v.split()[0]) * 1024
        total = vals["MemTotal"]
        return total - vals.get("MemAvailable", vals.get("MemFree", 0)), total
    except Exception:
        return None


def process_rss():
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) * 1024
    except Exception:
        pass
    return None


def disk_usage():
    try:
        u = shutil.disk_usage("/")
        return u.used, u.total
    except Exception:
        return None


def db_size():
    try:
        with connection.cursor() as c:
            c.execute("SELECT pg_database_size(current_database())")
            return int(c.fetchone()[0])
    except Exception:
        return None


# ── онлайн ───────────────────────────────────────────────────────────────────

def presence_counts():
    """(на экране, на связи, сокетов) без ботов."""
    from . import presence
    from .models import Profile
    fresh = [(p, act) for _, p, act, _, _ in presence.conn_snapshot()]
    bots = {str(x) for x in Profile.objects.filter(is_bot=True).values_list("id", flat=True)}
    active = {p for p, act in fresh if act and p not in bots}
    connected = {p for p, _ in fresh if p not in bots}
    sockets = sum(1 for p, _ in fresh if p not in bots)
    return len(active), len(connected), sockets


def online_users(limit=300):
    """Кто сейчас на связи: ник, аватар, приложение на экране или в фоне,
    сколько устройств и сколько минут подряд. «Скрытые» тоже в списке —
    это панель админа, — но с пометкой. Боты не считаются."""
    from . import presence
    from .models import Profile
    per = {}
    for _, p, act, _, since in presence.conn_snapshot():
        u = per.setdefault(p, {"active": False, "devices": 0, "since": None})
        u["active"] = u["active"] or act
        u["devices"] += 1
        if since is not None:
            u["since"] = since if u["since"] is None else max(u["since"], since)
    if not per:
        return []
    rows = Profile.objects.filter(id__in=list(per), is_bot=False).values("id", "username", "avatar_url", "hide_online", "role")
    out = []
    for r in rows:
        u = per[str(r["id"])]
        out.append({
            "id": str(r["id"]), "username": r["username"], "avatar_url": r["avatar_url"],
            "hidden": r["hide_online"], "role": r["role"],
            "active": u["active"], "devices": u["devices"],
            "online_s": int(u["since"]) if u["since"] is not None else None,
        })
    # На экране — выше, внутри — кто дольше в сети.
    out.sort(key=lambda x: (not x["active"], -(x["online_s"] or 0), x["username"].lower()))
    return out[:limit]


# ── сэмплер ──────────────────────────────────────────────────────────────────

def _loop():
    from .models import MetricSample
    prev = _cpu_times()
    last_cleanup = 0.0
    while True:
        # Ровно на границе минуты: точки разных дней ложатся друг на друга.
        time.sleep(SAMPLE_EVERY - (time.time() % SAMPLE_EVERY) + 0.5)
        try:
            close_old_connections()
            cur = _cpu_times()
            cpu = _cpu_pct(prev, cur)
            prev = cur
            # Несколько процессов api — снимок пишет один: кто первым занял
            # отметку этой минуты в общем кэше (без Redis кэш локальный, и
            # процесс один).
            from django.core.cache import cache
            minute = int(time.time() // SAMPLE_EVERY)
            if not cache.add(f"metrics:sample:{minute}", 1, SAMPLE_EVERY * 2):
                continue
            active, connected, sockets = presence_counts()
            mem = meminfo()
            la = loadavg()
            MetricSample.objects.create(
                ts=timezone.now().replace(second=0, microsecond=0),
                online=active, connected=connected, sockets=sockets,
                cpu=cpu, mem=round(100.0 * mem[0] / mem[1], 1) if mem else None,
                load1=la[0] if la else None,
            )
            # Напоминания питомцев: раз в час, один воркер (cache.add внутри).
            from .pets import maybe_send_reminders
            maybe_send_reminders()
            if time.time() - last_cleanup > 6 * 3600:
                last_cleanup = time.time()
                MetricSample.objects.filter(ts__lt=timezone.now() - timedelta(days=KEEP_DAYS)).delete()
                # Заодно — срок хранения жалоб и баг-репортов из политики.
                from .moderation import purge_old_reports
                purge_old_reports()
        except Exception:
            logger.exception("metrics: снимок не записан")
        finally:
            # Соединение — обратно в пул сразу, а не держать минуту до
            # следующего снимка (с пулом оно иначе занято всё время).
            close_old_connections()


def start_sampler():
    """Один поток на процесс. Зовёт asgi.py; повторный вызов ничего не делает."""
    global _started
    if os.environ.get("HYAX_METRICS_OFF"):
        return
    with _start_lock:
        if _started:
            return
        _started = True
    threading.Thread(target=_loop, name="metrics-sampler", daemon=True).start()
    logger.info("metrics: сэмплер запущен, шаг %s с", SAMPLE_EVERY)


# ── сводка для панели ────────────────────────────────────────────────────────

RANGES = {
    # окно, шаг корзины для графиков по времени (секунды)
    "24h": (timedelta(hours=24), 30 * 60),
    "7d": (timedelta(days=7), 3 * 3600),
    "30d": (timedelta(days=30), 12 * 3600),
}


def _bucket_counts(sql, params):
    # Запросы написаны под Postgres; на локальном стенде (sqlite) переводим на
    # лету: extract(epoch) → strftime, приведения типов — долой, floor/mod — свои.
    if connection.vendor == "sqlite":
        import re
        sql = re.sub(r"extract\(epoch from ([\w.]+)\)", r"strftime('%%s', \1)", sql)
        sql = sql.replace("::bigint", "").replace("::numeric", "")
        raw = connection.connection
        try:
            raw.create_function("floor", 1, lambda x: None if x is None else int(x // 1))
            raw.create_function("mod", 2, lambda a, b: None if a is None else a % b)
        except Exception:
            pass
    with connection.cursor() as c:
        c.execute(sql, params)
        return {int(b): int(n) for b, n in c.fetchall()}


def stt_summary(now):
    """Статистика расшифровки голосовых и видео за 24ч / 7д / 30д + стоимость OpenRouter."""
    from datetime import date
    from django.core.cache import cache
    from django.db.models import Count, Q, Sum
    from .models import Message

    today = date.today()
    day_buckets = []
    for i in range(30):
        d = (today - timedelta(days=i)).isoformat()
        day_buckets.append(cache.get(f"stt:day:{d}") or {})

    media_q = (Q(voice_url__isnull=False) & ~Q(voice_url="")) | (Q(video_url__isnull=False) & ~Q(video_url=""))
    out = {}
    for key, days in (("d1", 1), ("d7", 7), ("d30", 30)):
        qs = Message.objects.filter(media_q, created_at__gte=now - timedelta(days=days)).exclude(chat__kind="secret")
        agg = qs.aggregate(
            done=Count("id", filter=Q(transcript_status="done")),
            v_sec=Sum("voice_duration", filter=Q(transcript_status="done")),
            vid_sec=Sum("video_duration", filter=Q(transcript_status="done")),
        )
        db_reqs = int(agg["done"] or 0)
        db_sec = float((agg["v_sec"] or 0) + (agg["vid_sec"] or 0))
        b = day_buckets[:days]
        r_reqs = sum(int(x.get("requests") or 0) for x in b)
        r_or = sum(int(x.get("openrouter") or 0) for x in b)
        r_sec = sum(float(x.get("seconds") or 0.0) for x in b)
        r_cost = sum(float(x.get("cost_usd") or 0.0) for x in b)
        out[key] = {
            "requests": max(db_reqs, r_reqs),
            "openrouter": r_or,
            "audio_min": round(max(db_sec, r_sec) / 60.0, 1),
            "cost_usd": round(r_cost, 4),
        }
    return out


def summary(range_key="24h", tz_offset_min=0):
    from .models import Profile, Message, Chat, MetricSample, CallSession

    window, step = RANGES.get(range_key, RANGES["24h"])
    now = timezone.now()
    since = now - window
    off = int(tz_offset_min) * 60  # секунды к UTC → местное время клиента

    humans = Profile.objects.filter(is_bot=False)
    active, connected, sockets = presence_counts()
    mem, disk, la = meminfo(), disk_usage(), loadavg()
    latest = MetricSample.objects.order_by("-ts").first()

    # ---- онлайн и нагрузка по корзинам (из снимков) ----
    first_b = int(since.timestamp()) // step
    last_b = int(now.timestamp()) // step
    buckets = {b: {"on": [], "con": [], "cpu": [], "mem": []} for b in range(first_b, last_b + 1)}
    for ts, on, con, cpu, m in MetricSample.objects.filter(ts__gte=since).values_list("ts", "online", "connected", "cpu", "mem"):
        b = int(ts.timestamp()) // step
        if b in buckets:
            d = buckets[b]
            d["on"].append(on); d["con"].append(con)
            if cpu is not None: d["cpu"].append(cpu)
            if m is not None: d["mem"].append(m)

    msg_by_b = _bucket_counts(
        "SELECT floor(extract(epoch from created_at) / %s)::bigint AS b, count(*) FROM chat_message "
        "WHERE created_at >= %s AND deleted_for_all = false GROUP BY b",
        [step, since],
    )

    def avg(xs):
        return round(sum(xs) / len(xs), 1) if xs else None

    timeline = []
    for b, d in buckets.items():
        timeline.append({
            "t": b * step * 1000,
            "online_avg": avg(d["on"]),
            "online_max": max(d["on"]) if d["on"] else None,
            "cpu": avg(d["cpu"]),
            "mem": avg(d["mem"]),
            "messages": msg_by_b.get(b, 0),
        })

    # ---- по дням за 30 дней, в часовом поясе клиента ----
    day_since = now - timedelta(days=30)
    day = 86400
    regs = _bucket_counts(
        "SELECT floor((extract(epoch from created_at) + %s) / %s)::bigint AS d, count(*) FROM chat_profile "
        "WHERE created_at >= %s AND is_bot = false GROUP BY d",
        [off, day, day_since],
    )
    writers = _bucket_counts(
        "SELECT floor((extract(epoch from m.created_at) + %s) / %s)::bigint AS d, count(DISTINCT m.sender_id) "
        "FROM chat_message m JOIN chat_profile p ON p.id = m.sender_id "
        "WHERE m.created_at >= %s AND p.is_bot = false GROUP BY d",
        [off, day, day_since],
    )
    msgs_day = _bucket_counts(
        "SELECT floor((extract(epoch from created_at) + %s) / %s)::bigint AS d, count(*) FROM chat_message "
        "WHERE created_at >= %s AND deleted_for_all = false GROUP BY d",
        [off, day, day_since],
    )
    peak_day = {}
    for ts, on in MetricSample.objects.filter(ts__gte=day_since).values_list("ts", "online"):
        d = (int(ts.timestamp()) + off) // day
        peak_day[d] = max(peak_day.get(d, 0), on)
    d0, d1 = (int(day_since.timestamp()) + off) // day + 1, (int(now.timestamp()) + off) // day
    daily = [{
        # Полночь местного дня в UTC-миллисекундах: клиент подпишет датой.
        "t": (d * day - off) * 1000,
        "registrations": regs.get(d, 0),
        "writers": writers.get(d, 0),
        "messages": msgs_day.get(d, 0),
        "peak_online": peak_day.get(d),
    } for d in range(d0, d1 + 1)]

    # ---- по часам суток за 30 дней ----
    by_hour = _bucket_counts(
        "SELECT floor(mod(((extract(epoch from created_at) + %s) / 3600)::numeric, 24))::bigint AS h, count(*) "
        "FROM chat_message WHERE created_at >= %s AND deleted_for_all = false GROUP BY h",
        [off, day_since],
    )
    hours = [{"hour": h, "messages": by_hour.get(h, 0)} for h in range(24)]

    peak_24 = MetricSample.objects.filter(ts__gte=now - timedelta(hours=24)).order_by("-online", "-ts").values("online", "ts").first()
    peak_all = MetricSample.objects.order_by("-online", "-ts").values("online", "ts").first()
    first_sample = MetricSample.objects.order_by("ts").values_list("ts", flat=True).first()

    return {
        "now": now.isoformat(),
        "range": range_key if range_key in RANGES else "24h",
        "step_s": step,
        "live": {
            "online": active, "connected": connected, "sockets": sockets,
            "cpu": latest.cpu if latest else None,
            "load": la, "cores": os.cpu_count(),
            "mem_used": mem[0] if mem else None, "mem_total": mem[1] if mem else None,
            "disk_used": disk[0] if disk else None, "disk_total": disk[1] if disk else None,
            "rss": process_rss(), "db_size": db_size(),
            "uptime_s": int(time.time() - _t0),
            "sampling_since": first_sample.isoformat() if first_sample else None,
            "users_online": online_users(),
        },
        "totals": {
            "users": humans.count(),
            "users_24h": humans.filter(created_at__gte=now - timedelta(hours=24)).count(),
            "users_7d": humans.filter(created_at__gte=now - timedelta(days=7)).count(),
            "seen_24h": humans.filter(last_seen__gte=now - timedelta(hours=24)).count(),
            "seen_7d": humans.filter(last_seen__gte=now - timedelta(days=7)).count(),
            "seen_30d": humans.filter(last_seen__gte=now - timedelta(days=30)).count(),
            "bots": Profile.objects.filter(is_bot=True).count(),
            "messages": Message.objects.filter(deleted_for_all=False).count(),
            "messages_24h": Message.objects.filter(created_at__gte=now - timedelta(hours=24), deleted_for_all=False).count(),
            "chats_direct": Chat.objects.filter(kind="direct").count(),
            "chats_group": Chat.objects.filter(kind="group").count(),
            "channels": Chat.objects.filter(kind="channel").count(),
            "calls_24h": CallSession.objects.filter(created_at__gte=now - timedelta(hours=24)).count(),
            "peak_24h": peak_24["online"] if peak_24 else None,
            "peak_24h_at": peak_24["ts"].isoformat() if peak_24 else None,
            "peak_all": peak_all["online"] if peak_all else None,
            "peak_all_at": peak_all["ts"].isoformat() if peak_all else None,
        },
        "timeline": timeline,
        "daily": daily,
        "hours": hours,
        "stt": stt_summary(now),
        "gift_stats": gift_stats_summary(),
        "update_stats": update_stats_summary(now, range_key),
        "storage_stats": storage_nodes_summary(now),
        # Рейтинг вайбометра: у кого сколько (люди, без ботов), сверху больше.
        "vibe_top": [
            {
                "id": str(p.id), "username": p.username, "avatar_url": p.avatar_url,
                "vibe": p.vibe, "role": p.role,
                "vibe_title": p.vibe_title or "", "vibe_badge_style": p.vibe_badge_style or "",
            }
            for p in humans.filter(vibe__gt=0).order_by("-vibe", "username")[:100]
        ],
    }


def storage_nodes_summary(now=None):
    """Статус нод хранения, свободное место и последние задачи загрузки (Этап 2/3)."""
    from .models import RoomTorrentJob, StorageNode
    from .torrents import NODE_STALE_SECONDS

    now = now or timezone.now()
    cutoff = now - timedelta(seconds=NODE_STALE_SECONDS)
    nodes = [
        {
            "node_id": n.node_id,
            "platform": n.platform,
            "free_bytes": int(n.free_bytes or 0),
            "total_bytes": int(n.total_bytes or 0),
            "has_libtorrent": bool(n.has_libtorrent),
            "has_ytdlp": bool(n.has_ytdlp),
            "has_s3": bool(n.has_s3),
            "active_jobs": int(n.active_jobs or 0),
            "online": bool(n.updated_at and n.updated_at >= cutoff),
            "updated_at": n.updated_at.isoformat() if n.updated_at else None,
        }
        for n in StorageNode.objects.order_by("-free_bytes")
    ]
    recent_jobs = [
        {
            "id": str(j.id),
            "room_name": j.room.name if j.room else "",
            "source_kind": j.source_kind,
            "title": j.title or j.selected_file_name or "Видео",
            "status": j.status,
            "progress": float(j.progress or 0.0),
            "total_bytes": int(j.total_bytes or 0),
            "assigned_node": j.assigned_node or j.worker_node or "",
            "submitted_by": j.submitted_by.username if j.submitted_by else "",
            "created_at": j.created_at.isoformat() if j.created_at else None,
        }
        for j in RoomTorrentJob.objects.select_related("room", "submitted_by").order_by("-created_at")[:10]
    ]
    return {"nodes": nodes, "recent_jobs": recent_jobs}


def gift_stats_summary():
    """Статистика подарков по типам и пользователям (для страницы мониторинга)."""
    from django.db.models import Count, F
    from .models import AppIconGift, AuraGift, CollectibleCard, PetUnlock, PremiumOrder, Profile

    per_user = {}

    def _slot(uid):
        k = str(uid)
        row = per_user.get(k)
        if row is None:
            row = {
                "sent": {"premium": 0, "pet": 0, "aura": 0, "card": 0, "icon": 0, "total": 0},
                "received": {"premium": 0, "pet": 0, "aura": 0, "card": 0, "icon": 0, "total": 0},
            }
            per_user[k] = row
        return row

    def _add(qs, field, bucket, kind):
        for row in qs.values(field).annotate(cnt=Count("id")):
            uid = row.get(field)
            if not uid:
                continue
            c = int(row["cnt"] or 0)
            if c <= 0:
                continue
            s = _slot(uid)[bucket]
            s[kind] += c
            s["total"] += c

    prem_gifts = PremiumOrder.objects.filter(
        status=PremiumOrder.PAID, buyer_id__isnull=False
    ).exclude(buyer_id=F("profile_id"))
    _add(prem_gifts, "buyer_id", "sent", "premium")
    _add(prem_gifts, "profile_id", "received", "premium")

    pet_sent = PetUnlock.objects.filter(gifted_by_id__isnull=False).exclude(gifted_by_id=F("owner_id"))
    _add(pet_sent, "gifted_by_id", "sent", "pet")
    _add(PetUnlock.objects.filter(source__in=("gift", "grant")), "owner_id", "received", "pet")

    aura_sent = AuraGift.objects.filter(gifted_by_id__isnull=False).exclude(gifted_by_id=F("owner_id"))
    _add(aura_sent, "gifted_by_id", "sent", "aura")
    _add(AuraGift.objects.all(), "owner_id", "received", "aura")

    card_sent = CollectibleCard.objects.filter(gifted_by_id__isnull=False).exclude(gifted_by_id=F("owner_id"))
    _add(card_sent, "gifted_by_id", "sent", "card")
    _add(CollectibleCard.objects.all(), "owner_id", "received", "card")

    icon_sent = AppIconGift.objects.filter(gifted_by_id__isnull=False).exclude(gifted_by_id=F("owner_id"))
    _add(icon_sent, "gifted_by_id", "sent", "icon")
    _add(AppIconGift.objects.all(), "owner_id", "received", "icon")

    totals = {
        "premium_sent": 0, "pet_sent": 0, "aura_sent": 0, "card_sent": 0, "icon_sent": 0,
        "premium_received": 0, "pet_received": 0, "aura_received": 0, "card_received": 0, "icon_received": 0,
    }
    users = []
    if per_user:
        profiles = Profile.objects.filter(pk__in=list(per_user.keys()), is_bot=False)
        for p in profiles:
            st = per_user.get(str(p.id))
            if not st:
                continue
            if st["sent"]["total"] == 0 and st["received"]["total"] == 0:
                continue
            for kind in ("premium", "pet", "aura", "card", "icon"):
                totals[f"{kind}_sent"] += st["sent"][kind]
                totals[f"{kind}_received"] += st["received"][kind]
            users.append({
                "id": str(p.id),
                "username": p.username,
                "avatar_url": p.avatar_url,
                "role": p.role,
                "sent": st["sent"],
                "received": st["received"],
            })
        users.sort(key=lambda u: (-u["sent"]["total"], -u["received"]["total"], u["username"]))

    return {"totals": totals, "users": users}


def update_stats_summary(now, range_key="24h"):
    """Метрики обновлений клиентских устройств за выбранный период (для мониторинга)."""
    from .compat import latest_published_build
    from .models import Device

    norm_range = range_key if range_key in RANGES else "24h"
    window, _ = RANGES[norm_range]
    since = now - window

    latest = latest_published_build()
    latest_build = int(latest.get("build") or 0)
    latest_version = latest.get("version") or ""

    devices = list(
        Device.objects.filter(
            revoked_at__isnull=True,
            profile__is_bot=False,
            last_seen__gte=since,
        )
        .exclude(name__startswith="Бупень")
        .select_related("profile")
        .order_by("-last_seen")
    )

    if latest_build == 0:
        max_b = max((int(d.app_build or 0) for d in devices), default=0)
        if max_b > 0:
            latest_build = max_b
            ver = next((d.app_version for d in devices if d.app_build == max_b and d.app_version), "")
            latest_version = f"{ver}-{max_b}" if ver else f"#{max_b}"

    plat_buckets = {
        p: {"platform": p, "total": 0, "updated": 0, "outdated": 0, "legacy": 0}
        for p in ("ios", "android", "desktop", "web")
    }
    build_buckets = {}
    user_statuses = {}
    updated_list = []
    outdated_list = []
    updated_devices = 0
    outdated_devices = 0
    legacy_devices = 0

    for d in devices:
        b = int(d.app_build or 0)
        if b == 0:
            status = "legacy"
            legacy_devices += 1
        elif latest_build == 0 or b >= latest_build:
            status = "updated"
            updated_devices += 1
        else:
            status = "outdated"
            outdated_devices += 1

        plat = (d.platform or "").lower()
        if plat not in plat_buckets:
            plat_buckets[plat] = {"platform": plat or "other", "total": 0, "updated": 0, "outdated": 0, "legacy": 0}
        pb = plat_buckets[plat]
        pb["total"] += 1
        pb[status] += 1

        bb = build_buckets.get(b)
        if bb is None:
            bb = {
                "build": b,
                "version": d.app_version or "",
                "count": 0,
                "is_latest": bool(latest_build > 0 and b >= latest_build),
                "platforms": {},
            }
            build_buckets[b] = bb
        elif not bb["version"] and d.app_version:
            bb["version"] = d.app_version
        bb["count"] += 1
        pk = plat or "other"
        bb["platforms"][pk] = bb["platforms"].get(pk, 0) + 1

        uid = str(d.profile_id)
        us = user_statuses.setdefault(uid, {"all": True, "any": False})
        if status == "updated":
            us["any"] = True
        else:
            us["all"] = False

        item = {
            "profile_id": uid,
            "username": d.profile.username,
            "avatar_url": d.profile.avatar_url,
            "role": d.profile.role,
            "device_id": d.device_id,
            "name": d.name,
            "platform": d.platform,
            "app_version": d.app_version,
            "app_build": b,
            "native_build": d.native_build or "",
            "ota_channel": d.ota_channel or "",
            "status": status,
            "last_seen": d.last_seen.isoformat() if d.last_seen else None,
            "build_reported_at": d.build_reported_at.isoformat() if d.build_reported_at else None,
        }
        if status == "updated":
            if len(updated_list) < 100:
                updated_list.append(item)
        else:
            if len(outdated_list) < 100:
                outdated_list.append(item)

    total_devices = len(devices)
    updated_pct = round(100.0 * updated_devices / total_devices, 1) if total_devices else 100.0
    by_platform = [plat_buckets[p] for p in ("ios", "android", "desktop", "web")] + [
        v for k, v in plat_buckets.items() if k not in ("ios", "android", "desktop", "web") and v["total"] > 0
    ]
    by_build = sorted(
        build_buckets.values(),
        key=lambda x: (0 if x["build"] > 0 else 1, -x["build"]),
    )
    return {
        "range": norm_range,
        "latest_build": latest_build,
        "latest_version": latest_version,
        "total_devices": total_devices,
        "updated_devices": updated_devices,
        "outdated_devices": outdated_devices,
        "legacy_devices": legacy_devices,
        "updated_pct": updated_pct,
        "total_users": len(user_statuses),
        "users_all_updated": sum(1 for v in user_statuses.values() if v["all"]),
        "users_any_updated": sum(1 for v in user_statuses.values() if v["any"]),
        "by_platform": by_platform,
        "by_build": by_build,
        "outdated_list": outdated_list,
        "updated_list": updated_list,
    }


def registrations(date_from, date_to, tz_offset_min=0):
    """Регистрации людей (без ботов) с date_from по date_to включительно —
    даты в часовом поясе клиента. Число, разбивка по дням и последние ники."""
    from datetime import datetime, time as dtime, timezone as dtz
    from .models import Profile
    off = timedelta(minutes=int(tz_offset_min))
    start = datetime.combine(date_from, dtime.min).replace(tzinfo=dtz.utc) - off
    end = datetime.combine(date_to, dtime.min).replace(tzinfo=dtz.utc) - off + timedelta(days=1)
    qs = Profile.objects.filter(is_bot=False, created_at__gte=start, created_at__lt=end)
    # Длинный период — по месяцам, иначе столбики сливаются в шум.
    monthly = (date_to - date_from).days > 92
    bucket = (lambda d: d.replace(day=1)) if monthly else (lambda d: d)
    days = {}
    for ts in qs.values_list("created_at", flat=True):
        d = bucket((ts + off).date())
        days[d] = days.get(d, 0) + 1
    out_days, d = [], bucket(date_from)
    while d <= date_to and len(out_days) < 400:
        out_days.append({"date": d.isoformat(), "count": days.get(d, 0)})
        d = (d.replace(day=28) + timedelta(days=4)).replace(day=1) if monthly else d + timedelta(days=1)
    users = [{"username": u, "created_at": c.isoformat()} for u, c in qs.order_by("-created_at").values_list("username", "created_at")[:100]]
    return {"from": date_from.isoformat(), "to": date_to.isoformat(), "count": qs.count(),
            "unit": "month" if monthly else "day", "days": out_days, "users": users}
