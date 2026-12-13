"""Админка Бупеня («Сеть WYX»): единый мониторинг, управление узлами и генератор Docker-бандла."""
import pathlib
import re
from collections import defaultdict
from datetime import timedelta

from django.db.models import Avg, Count, Q
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import permissions
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from rest_framework.views import APIView

from .device_auth import DeviceJWTAuthentication
from .management.commands.vpn_probe import probe, resolve
from .models import VpnAccess, VpnNode, VpnNodeSample, VpnReport
from .serializers import is_admin_profile
from .vpn_agent import (
    agent_url_for,
    build_bundle_tar_gz,
    default_agent_port,
    default_agent_token,
    fetch_info,
    poll_node_stats,
    sync_node_users,
)

_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}
ONLINE_WINDOW = timedelta(minutes=10)
AGENT_FRESH_WINDOW = timedelta(minutes=5)


def _require_admin(request):
    if not is_admin_profile(getattr(request.user, "profile", None)):
        return Response({"error": "Только для администраторов"}, status=403)
    return None


def _slugify_ru(name: str, fallback: str = "node") -> str:
    raw = "".join(_TRANSLIT.get(ch, ch) for ch in str(name or "").lower())
    slug = re.sub(r"[^a-z0-9]+", "-", raw).strip("-")[:40]
    base = slug or re.sub(r"[^a-z0-9]+", "-", str(fallback or "node").lower()).strip("-")[:40] or "node"
    cand = base
    i = 2
    while VpnNode.objects.filter(slug=cand).exists():
        suf = f"-{i}"
        cand = base[: 48 - len(suf)] + suf
        i += 1
    return cand


def _avatar_url(profile, request):
    if not profile or not getattr(profile, "avatar", None):
        return None
    try:
        url = profile.avatar.url
        return request.build_absolute_uri(url) if request else url
    except Exception:
        return None


def _node_dict(n: VpnNode, extra=None):
    st = n.agent_stats if isinstance(n.agent_stats, dict) else {}
    d = {
        "id": n.id,
        "slug": n.slug,
        "name": n.name,
        "kind": n.kind,
        "host": n.host,
        "port": n.port,
        "sni": n.sni,
        "public_key": n.public_key,
        "short_id": n.short_id,
        "fingerprint": n.fingerprint,
        "flow": n.flow,
        "weight": n.weight,
        "enabled": n.enabled,
        "min_build": n.min_build,
        "note": n.note,
        "ok": n.ok,
        "rtt_ms": n.rtt_ms,
        "checked_at": n.checked_at.isoformat() if n.checked_at else None,
        "last_ok_at": n.last_ok_at.isoformat() if n.last_ok_at else None,
        "last_error": n.last_error,
        "ips": [x.strip() for x in (n.ips or "").split(",") if x.strip()],
        "has_agent": bool(n.agent_url),
        "agent_url": n.agent_url,
        "last_sync_at": n.last_sync_at.isoformat() if n.last_sync_at else None,
        "last_sync_error": n.last_sync_error,
        "agent_stats": {
            "disk_pct": st.get("disk_pct"),
            "disk_free_gb": st.get("disk_free_gb"),
            "mem_pct": st.get("mem_pct"),
            "load1": st.get("load1"),
            "rx_bytes": st.get("rx_bytes"),
            "tx_bytes": st.get("tx_bytes"),
            "users_count": st.get("users_count"),
            "uptime_s": st.get("uptime_s"),
            "fetched_at": st.get("fetched_at"),
        } if st else None,
    }
    if extra:
        d.update(extra)
    return d


def _parse_iso(val):
    if not val:
        return None
    from django.utils.dateparse import parse_datetime
    return parse_datetime(str(val))


class AdminVpnOverviewView(APIView):
    """GET /api/admin/vpn/overview/?range=24h|7d — мониторинг узлов и активных пользователей Бупеня."""
    authentication_classes = [SessionAuthentication, DeviceJWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        denied = _require_admin(request)
        if denied:
            return denied

        rng = "7d" if request.query_params.get("range") == "7d" else "24h"
        now = timezone.now()
        since_10m = now - ONLINE_WINDOW
        since_24h = now - timedelta(hours=24)
        since_7d = now - timedelta(days=7)
        since_range = since_7d if rng == "7d" else since_24h

        nodes = list(VpnNode.objects.all().order_by("-weight", "slug"))
        nodes_by_id = {n.id: n for n in nodes}

        # Статистика по отчётам за 24ч / 7д на каждый узел
        agg_24h = {
            r["node_id"]: r
            for r in VpnReport.objects.filter(at__gte=since_24h, node__isnull=False)
            .values("node_id")
            .annotate(
                total=Count("id"),
                ok_cnt=Count("id", filter=Q(ok=True)),
                users=Count("access_id", distinct=True, filter=Q(ok=True)),
                avg_rtt=Avg("rtt_ms", filter=Q(ok=True, rtt_ms__isnull=False)),
            )
        }
        agg_7d = {
            r["node_id"]: r
            for r in VpnReport.objects.filter(at__gte=since_7d, node__isnull=False)
            .values("node_id")
            .annotate(
                users=Count("access_id", distinct=True, filter=Q(ok=True)),
                total=Count("id"),
                ok_cnt=Count("id", filter=Q(ok=True)),
            )
        }
        # Аптайм из VpnNodeSample за 24ч
        sample_24h = {
            r["node_id"]: r
            for r in VpnNodeSample.objects.filter(at__gte=since_24h)
            .values("node_id")
            .annotate(total=Count("id"), ok_cnt=Count("id", filter=Q(ok=True)))
        }

        # Кто на какой стране сейчас (последний ok=True за 10 мин + свежий онлайн от агентов)
        online_by_user = {}
        recent_ok = (
            VpnReport.objects.filter(ok=True, at__gte=since_10m, node__isnull=False)
            .select_related("access__profile", "node")
            .order_by("-at")
        )
        for rep in recent_ok:
            prof = rep.access.profile
            if prof.id in online_by_user:
                continue
            online_by_user[prof.id] = {
                "profile_id": str(prof.id),
                "username": prof.username,
                "avatar_url": _avatar_url(prof, request),
                "node_id": rep.node_id,
                "node_slug": rep.node.slug,
                "node_name": rep.node.name,
                "rtt_ms": rep.rtt_ms,
                "net": rep.net,
                "app": rep.app or rep.access.last_app,
                "at": rep.at.isoformat(),
                "rx_bytes": None,
                "tx_bytes": None,
                "source": "report",
            }

        # Дополняем свежим онлайном от агентов (если данные свежее 5 минут)
        agent_user_map = {}
        for n in nodes:
            st = n.agent_stats if isinstance(n.agent_stats, dict) else {}
            fetched_at = _parse_iso(st.get("fetched_at"))
            if not fetched_at or (now - fetched_at) > AGENT_FRESH_WINDOW:
                continue
            per_user = st.get("per_user") if isinstance(st.get("per_user"), dict) else {}
            for email, info in per_user.items():
                if not isinstance(info, dict):
                    continue
                uname = email[4:] if email.startswith("wyx-") else email
                agent_user_map[(uname, n.id)] = info
            for email in st.get("online_emails") or []:
                if not isinstance(email, str):
                    continue
                uname = email[4:] if email.startswith("wyx-") else email
                acc = VpnAccess.objects.select_related("profile").filter(profile__username=uname).first()
                if not acc:
                    continue
                info = per_user.get(email, {}) if isinstance(per_user, dict) else {}
                existing = online_by_user.get(acc.profile_id)
                if existing and existing["node_id"] == n.id:
                    existing["rx_bytes"] = info.get("down")
                    existing["tx_bytes"] = info.get("up")
                    existing["source"] = "report+agent"
                elif not existing:
                    online_by_user[acc.profile_id] = {
                        "profile_id": str(acc.profile_id),
                        "username": acc.profile.username,
                        "avatar_url": _avatar_url(acc.profile, request),
                        "node_id": n.id,
                        "node_slug": n.slug,
                        "node_name": n.name,
                        "rtt_ms": None,
                        "net": "",
                        "app": acc.last_app,
                        "at": fetched_at.isoformat(),
                        "rx_bytes": info.get("down"),
                        "tx_bytes": info.get("up"),
                        "source": "agent",
                    }

        # Проставляем трафик из агента, если у онлайн-пользователя он ещё не заполнен
        for item in online_by_user.values():
            info = agent_user_map.get((item["username"], item["node_id"]))
            if info and item["rx_bytes"] is None:
                item["rx_bytes"] = info.get("down")
                item["tx_bytes"] = info.get("up")

        online_list = sorted(online_by_user.values(), key=lambda x: x["at"], reverse=True)
        online_per_node = defaultdict(int)
        for item in online_list:
            online_per_node[item["node_id"]] += 1

        node_rows = []
        total_rx = 0
        total_tx = 0
        for n in nodes:
            a24 = agg_24h.get(n.id, {})
            a7 = agg_7d.get(n.id, {})
            s24 = sample_24h.get(n.id, {})
            t24 = a24.get("total") or 0
            ok24 = a24.get("ok_cnt") or 0
            st_tot = s24.get("total") or 0
            st_ok = s24.get("ok_cnt") or 0
            st = n.agent_stats if isinstance(n.agent_stats, dict) else {}
            total_rx += int(st.get("rx_bytes") or 0)
            total_tx += int(st.get("tx_bytes") or 0)

            node_rows.append(_node_dict(n, {
                "online_users": online_per_node.get(n.id, 0),
                "users_24h": a24.get("users") or 0,
                "users_7d": a7.get("users") or 0,
                "reports_24h": t24,
                "success_rate_24h": round(ok24 * 100 / t24, 1) if t24 else None,
                "client_avg_rtt_ms": round(a24["avg_rtt"]) if a24.get("avg_rtt") is not None else None,
                "uptime_24h": round(st_ok * 100 / st_tot, 1) if st_tot else None,
            }))

        # Таймлайн: шаг 1ч для 24h, 6ч для 7d
        step = timedelta(hours=6) if rng == "7d" else timedelta(hours=1)
        bucket_sec = int(step.total_seconds())
        start_ts = int(since_range.timestamp()) // bucket_sec * bucket_sec
        end_ts = int(now.timestamp()) // bucket_sec * bucket_sec
        buckets = {}
        ts = start_ts
        while ts <= end_ts:
            buckets[ts] = {"t": ts * 1000, "users_set": set(), "ok": 0, "err": 0}
            ts += bucket_sec

        for acc_id, ok_flag, at_dt in VpnReport.objects.filter(at__gte=since_range).values_list("access_id", "ok", "at"):
            bts = int(at_dt.timestamp()) // bucket_sec * bucket_sec
            b = buckets.get(bts)
            if not b:
                continue
            if ok_flag:
                b["ok"] += 1
                b["users_set"].add(acc_id)
            else:
                b["err"] += 1

        timeline = [
            {"t": b["t"], "active_users": len(b["users_set"]), "ok": b["ok"], "err": b["err"]}
            for b in (buckets[k] for k in sorted(buckets))
        ]

        # Недавние ошибки клиентов
        recent_errors = []
        for rep in VpnReport.objects.filter(ok=False).select_related("access__profile", "node").order_by("-at")[:25]:
            recent_errors.append({
                "at": rep.at.isoformat(),
                "username": rep.access.profile.username,
                "node_id": rep.node_id,
                "node_slug": rep.node.slug if rep.node else "",
                "node_name": rep.node.name if rep.node else "—",
                "net": rep.net,
                "app": rep.app,
                "error": rep.error,
            })

        # Топ пользователей за 7 дней
        top_users = []
        top_rows = (
            VpnReport.objects.filter(at__gte=since_7d)
            .values("access__profile__id", "access__profile__username", "access__last_app", "access__last_seen_at")
            .annotate(reports=Count("id"), ok_cnt=Count("id", filter=Q(ok=True)))
            .order_by("-reports")[:15]
        )
        for row in top_rows:
            last_rep = (
                VpnReport.objects.filter(access__profile_id=row["access__profile__id"], ok=True, node__isnull=False)
                .select_related("node")
                .order_by("-at")
                .first()
            )
            top_users.append({
                "username": row["access__profile__username"],
                "reports": row["reports"],
                "ok_cnt": row["ok_cnt"],
                "last_node_name": last_rep.node.name if last_rep else "—",
                "last_seen_at": row["access__last_seen_at"].isoformat() if row["access__last_seen_at"] else None,
                "last_app": row["access__last_app"] or "",
            })

        # Сводка по отчётам 24ч и 7д
        rep_24h = VpnReport.objects.filter(at__gte=since_24h).aggregate(
            total=Count("id"),
            ok_cnt=Count("id", filter=Q(ok=True)),
            users=Count("access_id", distinct=True, filter=Q(ok=True)),
        )
        users_7d = VpnReport.objects.filter(at__gte=since_7d, ok=True).values("access_id").distinct().count()
        t24_all = rep_24h["total"] or 0
        ok24_all = rep_24h["ok_cnt"] or 0

        enabled_nodes = [n for n in nodes if n.enabled]
        alive_nodes = [n for n in enabled_nodes if n.ok]
        dead_nodes = [n for n in enabled_nodes if not n.ok]

        return Response({
            "range": rng,
            "summary": {
                "online_now": len(online_list),
                "active_24h": rep_24h["users"] or 0,
                "active_7d": users_7d,
                "access_total": VpnAccess.objects.filter(enabled=True).count(),
                "nodes_total": len(nodes),
                "nodes_enabled": len(enabled_nodes),
                "nodes_alive": len(alive_nodes),
                "nodes_dead": len(dead_nodes),
                "success_rate_24h": round(ok24_all * 100 / t24_all, 1) if t24_all else None,
                "reports_24h": t24_all,
                "total_rx_bytes": total_rx,
                "total_tx_bytes": total_tx,
                "agent_token_configured": bool(default_agent_token()),
                "default_agent_port": default_agent_port(),
            },
            "online": online_list,
            "nodes": node_rows,
            "timeline": timeline,
            "recent_errors": recent_errors,
            "top_users": top_users,
        })


class AdminVpnNodesView(APIView):
    """POST /api/admin/vpn/nodes/ — подключить новый узел по IP+названию (через агента) или вручную."""
    authentication_classes = [SessionAuthentication, DeviceJWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        denied = _require_admin(request)
        if denied:
            return denied

        d = request.data if isinstance(request.data, dict) else {}
        host = str(d.get("host") or "").strip()
        name = str(d.get("name") or "").strip()
        if not host or not name:
            return Response({"error": "Укажите IP/хост и название узла"}, status=400)

        manual = bool(d.get("manual"))
        weight = int(d.get("weight") or 14)
        slug = str(d.get("slug") or "").strip() or _slugify_ru(name, host)
        if VpnNode.objects.filter(slug=slug).exists():
            return Response({"error": f"Узел со slug «{slug}» уже существует"}, status=400)

        if manual:
            kind = str(d.get("kind") or VpnNode.KIND_REALITY)
            if kind not in (VpnNode.KIND_REALITY, VpnNode.KIND_XHTTP):
                return Response({"error": "kind должен быть reality или xhttp"}, status=400)
            node = VpnNode.objects.create(
                slug=slug,
                name=name[:80],
                kind=kind,
                host=host[:200],
                port=int(d.get("port") or 443),
                sni=str(d.get("sni") or "dl.google.com")[:200],
                public_key=str(d.get("public_key") or "")[:120],
                short_id=str(d.get("short_id") or "")[:32],
                fingerprint=str(d.get("fingerprint") or "chrome")[:32],
                flow=str(d.get("flow") or "")[:40],
                path=str(d.get("path") or "")[:200],
                probe_url=str(d.get("probe_url") or "")[:300],
                weight=weight,
                enabled=bool(d.get("enabled", True)),
                note=str(d.get("note") or "")[:300],
            )
            ok, rtt, err = probe(node)
            ips = resolve(node.host, node.port)
            VpnNode.objects.filter(pk=node.pk).update(
                ok=ok,
                rtt_ms=rtt,
                checked_at=timezone.now(),
                last_error=err,
                **({"last_ok_at": timezone.now()} if ok else {}),
                **({"ips": ",".join(ips)} if ips else {}),
            )
            node.refresh_from_db()
            return Response({"node": _node_dict(node), "sync": None}, status=201)

        agent_port = int(d.get("agent_port") or default_agent_port())
        agent_url = str(d.get("agent_url") or "").strip() or agent_url_for(host, agent_port)
        token = str(d.get("agent_token") or "").strip()
        try:
            info = fetch_info(agent_url, token=token)
        except Exception as e:  # noqa: BLE001
            return Response({"error": f"Не удалось подключиться к агенту {agent_url}: {e}"}, status=400)

        node = VpnNode.objects.create(
            slug=slug,
            name=name[:80],
            kind=VpnNode.KIND_REALITY,
            host=host[:200],
            port=int(info.get("port") or 8444),
            sni=str(info.get("sni") or "dl.google.com")[:200],
            public_key=str(info.get("public_key") or "")[:120],
            short_id=str(info.get("short_id") or "")[:32],
            fingerprint=str(info.get("fingerprint") or "chrome")[:32],
            flow=str(info.get("flow") or "")[:40],
            weight=weight,
            enabled=True,
            note=str(d.get("note") or "")[:300],
            agent_url=agent_url[:250],
            agent_token=token[:128],
        )

        sync_res = None
        sync_err = ""
        try:
            sync_res = sync_node_users(node)
        except Exception as e:  # noqa: BLE001
            sync_err = str(e)
        try:
            poll_node_stats(node)
        except Exception:
            pass

        now = timezone.now()
        ok, rtt, err = probe(node)
        ips = resolve(node.host, node.port)
        VpnNode.objects.filter(pk=node.pk).update(
            ok=ok,
            rtt_ms=rtt,
            checked_at=now,
            last_error=err,
            **({"last_ok_at": now} if ok else {}),
            **({"ips": ",".join(ips)} if ips else {}),
        )
        VpnNodeSample.objects.create(node=node, at=now, ok=ok, rtt_ms=rtt)
        node.refresh_from_db()
        return Response({"node": _node_dict(node), "sync": sync_res, "sync_error": sync_err}, status=201)


class AdminVpnNodeDetailView(APIView):
    """PATCH / DELETE /api/admin/vpn/nodes/<int:pk>/ — правка или удаление узла."""
    authentication_classes = [SessionAuthentication, DeviceJWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, pk):
        denied = _require_admin(request)
        if denied:
            return denied
        node = VpnNode.objects.filter(pk=pk).first()
        if not node:
            return Response({"error": "Узел не найден"}, status=404)

        d = request.data if isinstance(request.data, dict) else {}
        old_host = node.host
        fields = []
        for attr, limit in (("name", 80), ("host", 200), ("sni", 200), ("note", 300), ("agent_url", 250)):
            if attr in d:
                setattr(node, attr, str(d[attr] or "").strip()[:limit])
                fields.append(attr)
        for attr in ("port", "weight", "min_build"):
            if attr in d:
                setattr(node, attr, int(d[attr]))
                fields.append(attr)
        if "enabled" in d:
            node.enabled = bool(d["enabled"])
            fields.append("enabled")
        if "agent_token" in d:
            node.agent_token = str(d["agent_token"] or "").strip()[:128]
            fields.append("agent_token")
        if node.host != old_host:
            ips = resolve(node.host, node.port)
            if ips:
                node.ips = ",".join(ips)
                fields.append("ips")
        if fields:
            node.save(update_fields=fields)
        return Response({"node": _node_dict(node)})

    def delete(self, request, pk):
        denied = _require_admin(request)
        if denied:
            return denied
        deleted, _ = VpnNode.objects.filter(pk=pk).delete()
        if not deleted:
            return Response({"error": "Узел не найден"}, status=404)
        return Response({"ok": True})


class AdminVpnNodeActionView(APIView):
    """POST /api/admin/vpn/nodes/<int:pk>/action/ — probe или sync по кнопке из админки."""
    authentication_classes = [SessionAuthentication, DeviceJWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        denied = _require_admin(request)
        if denied:
            return denied
        node = VpnNode.objects.filter(pk=pk).first()
        if not node:
            return Response({"error": "Узел не найден"}, status=404)

        d = request.data if isinstance(request.data, dict) else {}
        action = str(d.get("action") or "probe").strip()
        if action == "probe":
            now = timezone.now()
            ok, rtt, err = probe(node)
            ips = resolve(node.host, node.port)
            upd = {"ok": ok, "rtt_ms": rtt, "checked_at": now, "last_error": err}
            if ok:
                upd["last_ok_at"] = now
            if ips:
                upd["ips"] = ",".join(ips)
            VpnNode.objects.filter(pk=node.pk).update(**upd)
            VpnNodeSample.objects.create(node=node, at=now, ok=ok, rtt_ms=rtt)
            node.refresh_from_db()
            return Response({"node": _node_dict(node)})

        if action == "sync":
            if not node.agent_url:
                return Response({"error": "У этого узла не подключён Docker-агент"}, status=400)
            try:
                sync_res = sync_node_users(node)
                try:
                    poll_node_stats(node)
                except Exception:
                    pass
                node.refresh_from_db()
                return Response({"node": _node_dict(node), "sync": sync_res})
            except Exception as e:  # noqa: BLE001
                node.refresh_from_db()
                return Response({"error": f"Ошибка синхронизации: {e}", "node": _node_dict(node)}, status=502)

        return Response({"error": "Неизвестное действие"}, status=400)


class AdminVpnBundleView(APIView):
    """GET/POST /api/admin/vpn/bundle/ — скачать готовый tar.gz-бандл Docker-узла."""
    authentication_classes = [SessionAuthentication, DeviceJWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def _serve(self, request, params):
        denied = _require_admin(request)
        if denied:
            return denied
        token = default_agent_token()
        if not token:
            return Response(
                {"error": "В .env сервера не задан VPN_NODE_AGENT_TOKEN — добавьте токен и перезапустите API."},
                status=400,
            )
        try:
            xray_port = int(params.get("xray_port") or 8444)
            agent_port = int(params.get("agent_port") or default_agent_port())
        except ValueError:
            return Response({"error": "Некорректный порт"}, status=400)
        sni = str(params.get("sni") or "dl.google.com").strip() or "dl.google.com"
        diwatch_ip = str(params.get("diwatch_ip") or "").strip()

        archive = build_bundle_tar_gz(
            token=token,
            xray_port=xray_port,
            agent_port=agent_port,
            sni=sni,
            diwatch_ip=diwatch_ip,
        )
        resp = HttpResponse(archive, content_type="application/gzip")
        resp["Content-Disposition"] = 'attachment; filename="bypen-node-bundle.tar.gz"'
        return resp

    def get(self, request):
        return self._serve(request, request.query_params)

    def post(self, request):
        return self._serve(request, request.data if isinstance(request.data, dict) else {})


@ensure_csrf_cookie
def bypen_admin_page(request):
    """Отдельная страница админки Бупеня (/admin/bypen/), без зависимости от клиента WYX."""
    html = (pathlib.Path(__file__).resolve().parent / "vpn_admin_ui.html").read_text(encoding="utf-8")
    resp = HttpResponse(html, content_type="text/html; charset=utf-8")
    resp["Cache-Control"] = "no-store"
    return resp
