"""Управление Docker-узлами Бупеня (https://<ip>:8445) и генерация архива развёртывания."""
import io
import json
import logging
import os
import pathlib
import ssl
import tarfile
import urllib.error
import urllib.request

log = logging.getLogger(__name__)
TIMEOUT = 10
BUNDLE_DIR = pathlib.Path(__file__).resolve().parent / "vpn_node_bundle"


def default_agent_token() -> str:
    return os.getenv("VPN_NODE_AGENT_TOKEN", "").strip()


def default_agent_port() -> int:
    try:
        return int(os.getenv("VPN_NODE_AGENT_PORT", "8445"))
    except ValueError:
        return 8445


def agent_url_for(host: str, port=None) -> str:
    h = str(host or "").strip()
    if h.startswith(("http://", "https://")):
        return h.rstrip("/")
    p = int(port or default_agent_port())
    if ":" in h and not h.startswith("["):
        h = f"[{h}]"
    return f"https://{h}:{p}"


def _ssl_context():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _request_json(url: str, token: str, payload=None):
    hdrs = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    body = None
    if payload is not None:
        hdrs["Content-Type"] = "application/json"
        body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=hdrs, method="POST" if payload is not None else "GET")
    ctx = _ssl_context() if url.startswith("https://") else None
    with urllib.request.urlopen(req, timeout=TIMEOUT, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _token_for(node=None, explicit_token: str = "") -> str:
    tok = (explicit_token or (getattr(node, "agent_token", "") if node else "") or default_agent_token()).strip()
    if not tok:
        raise ValueError("Не задан VPN_NODE_AGENT_TOKEN")
    return tok


def fetch_info(agent_url: str, token: str = "") -> dict:
    """Получить метаданные Reality (/info) с Docker-агента нового узла."""
    tok = _token_for(explicit_token=token)
    return _request_json(agent_url.rstrip("/") + "/info", tok)


def sync_node_users(node) -> dict:
    """Синхронизировать активные UUID (VpnAccess) на узел с агентом."""
    from django.utils import timezone
    from .models import VpnAccess, VpnNode

    if not node.agent_url:
        return {"status": "skipped", "count": 0}
    tok = _token_for(node=node)
    users = [
        {"uuid": str(uid), "email": f"wyx-{username}"}
        for uid, username in VpnAccess.objects.filter(enabled=True)
        .select_related("profile")
        .order_by("uuid")
        .values_list("uuid", "profile__username")
    ]
    try:
        res = _request_json(node.agent_url.rstrip("/") + "/sync", tok, {"users": users})
        VpnNode.objects.filter(pk=node.pk).update(last_sync_at=timezone.now(), last_sync_error="")
        return res
    except Exception as e:  # noqa: BLE001
        err = f"{type(e).__name__}: {e}"[:300]
        VpnNode.objects.filter(pk=node.pk).update(last_sync_error=err)
        raise


def poll_node_stats(node) -> dict:
    """Снять телеметрию (/stats) с агента и сохранить в VpnNode.agent_stats."""
    from django.utils import timezone
    from .models import VpnNode

    if not node.agent_url:
        return {}
    tok = _token_for(node=node)
    stats = _request_json(node.agent_url.rstrip("/") + "/stats", tok)
    stats["fetched_at"] = timezone.now().isoformat()
    VpnNode.objects.filter(pk=node.pk).update(agent_stats=stats)
    node.agent_stats = stats
    return stats


def sync_all_agent_nodes():
    """Синхронизировать список пользователей на все узлы с настроенным agent_url."""
    from .models import VpnNode

    for n in VpnNode.objects.exclude(agent_url="").filter(enabled=True):
        try:
            sync_node_users(n)
        except Exception as e:  # noqa: BLE001
            log.warning("vpn_agent sync %s failed: %s", n.slug, e)


def sync_agents_soon():
    """Фоновая синхронизация Docker-узлов при выдаче нового доступа."""
    from .bgthread import spawn
    from .models import VpnNode

    if not VpnNode.objects.exclude(agent_url="").filter(enabled=True).exists():
        return
    spawn(sync_all_agent_nodes, name="vpn-agent-sync")


def build_bundle_tar_gz(
    token: str,
    xray_port: int = 8444,
    agent_port: int = 8445,
    sni: str = "dl.google.com",
    diwatch_ip: str = "",
) -> bytes:
    """Собрать готовый tar.gz-бандл с Dockerfile, agent.py, compose, deploy.sh и .env."""
    tok = str(token or "").strip()
    if not tok:
        raise ValueError("Токен агента не задан")
    env_text = (
        f"NODE_AGENT_TOKEN={tok}\n"
        f"XRAY_PORT={int(xray_port)}\n"
        f"AGENT_PORT={int(agent_port)}\n"
        f"REALITY_SNI={str(sni or 'dl.google.com').strip()}\n"
        f"DIWATCH_IP={str(diwatch_ip or '').strip()}\n"
    )
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for fname in ("Dockerfile", "agent.py", "docker-compose.yml", "deploy.sh", "README.md"):
            fpath = BUNDLE_DIR / fname
            data = fpath.read_bytes()
            info = tarfile.TarInfo(name=fname)
            info.size = len(data)
            info.mode = 0o755 if fname in ("deploy.sh", "agent.py") else 0o644
            tar.addfile(info, io.BytesIO(data))
        env_bytes = env_text.encode("utf-8")
        env_info = tarfile.TarInfo(name=".env")
        env_info.size = len(env_bytes)
        env_info.mode = 0o600
        tar.addfile(env_info, io.BytesIO(env_bytes))
    return buf.getvalue()
