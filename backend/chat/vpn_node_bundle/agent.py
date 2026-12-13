#!/usr/bin/env python3
"""Агент Docker-узла Бупеня («Сеть WYX»): управляет Xray VLESS+Reality и отдаёт
метаданные/статистику/синхронизацию UUID по HTTPS с Bearer-авторизацией.

Только стандартная библиотека Python 3.
"""
import hmac
import http.server
import json
import os
import pathlib
import secrets
import shutil
import signal
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import uuid

XRAY_BIN = os.getenv("XRAY_BIN", "/usr/local/bin/xray")
DATA_DIR = pathlib.Path(os.getenv("DATA_DIR", "/data"))
XRAY_PORT = int(os.getenv("XRAY_PORT", "8444"))
AGENT_PORT = int(os.getenv("AGENT_PORT", "8445"))
REALITY_SNI = os.getenv("REALITY_SNI", "dl.google.com").strip() or "dl.google.com"
AGENT_TOKEN = os.getenv("NODE_AGENT_TOKEN", "").strip()
AGENT_TLS = os.getenv("AGENT_TLS", "1").strip() not in ("0", "false", "no")
API_PORT = int(os.getenv("XRAY_API_PORT", "10085"))
ONLINE_WINDOW_SEC = 300


def parse_x25519_output(text: str):
    """Разбор вывода `xray x25519` (поддерживает Xray 25+/26+ и более ранние)."""
    priv = ""
    pub = ""
    for line in str(text or "").splitlines():
        if ":" not in line:
            continue
        k, v = [x.strip() for x in line.split(":", 1)]
        kl = k.lower().replace(" ", "")
        if kl == "privatekey":
            priv = v
        elif kl in ("password", "publickey", "password(publickey)"):
            pub = v
    if not priv or not pub:
        raise ValueError(f"Unexpected x25519 output: {text!r}")
    return priv, pub


def build_xray_config(port: int, sni: str, private_key: str, short_id: str, clients: list):
    """Собрать JSON-конфигурацию Xray (VLESS+Reality + локальный StatsService)."""
    normalized = []
    for c in clients:
        uid = str(uuid.UUID(str(c["uuid"])))
        email = str(c.get("email") or f"wyx-{uid[:8]}")
        normalized.append({"id": uid, "email": email, "level": 0})
    return {
        "log": {"loglevel": "warning"},
        "stats": {},
        "api": {"tag": "api", "services": ["StatsService"]},
        "policy": {
            "levels": {
                "0": {
                    "statsUserUplink": True,
                    "statsUserDownlink": True,
                    "statsUserOnline": True,
                }
            },
            "system": {
                "statsInboundUplink": True,
                "statsInboundDownlink": True,
            },
        },
        "inbounds": [
            {
                "tag": "vless-reality",
                "listen": "0.0.0.0",
                "port": int(port),
                "protocol": "vless",
                "settings": {"clients": normalized, "decryption": "none"},
                "streamSettings": {
                    "network": "raw",
                    "security": "reality",
                    "realitySettings": {
                        "show": False,
                        "target": f"{sni}:443",
                        "xver": 0,
                        "serverNames": [sni],
                        "privateKey": private_key,
                        "shortIds": [short_id],
                    },
                },
            },
            {
                "tag": "api",
                "listen": "127.0.0.1",
                "port": API_PORT,
                "protocol": "dokodemo-door",
                "settings": {"address": "127.0.0.1"},
            },
        ],
        "outbounds": [
            {"tag": "direct", "protocol": "freedom"},
            {"tag": "block", "protocol": "blackhole"},
        ],
        "routing": {
            "rules": [
                {"type": "field", "inboundTag": ["api"], "outboundTag": "api"},
                {"type": "field", "ip": ["geoip:private"], "outboundTag": "block"},
            ]
        },
    }


def parse_stats_json(raw: str):
    """Разобрать вывод `xray api statsquery` в (rx_bytes, tx_bytes, per_user)."""
    rx_bytes = 0
    tx_bytes = 0
    per_user = {}
    if not raw or not raw.strip():
        return rx_bytes, tx_bytes, per_user
    data = json.loads(raw)
    items = data.get("stat") if isinstance(data, dict) else []
    if not isinstance(items, list):
        return rx_bytes, tx_bytes, per_user
    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "")
        val = int(item.get("value") or 0)
        parts = name.split(">>>")
        if len(parts) != 4:
            continue
        scope, ident, _traffic, direction = parts
        if scope == "inbound" and ident == "vless-reality":
            if direction == "uplink":
                rx_bytes += val
            elif direction == "downlink":
                tx_bytes += val
        elif scope == "user":
            u = per_user.setdefault(ident, {"up": 0, "down": 0})
            if direction == "uplink":
                u["up"] += val
            elif direction == "downlink":
                u["down"] += val
    return rx_bytes, tx_bytes, per_user


def normalize_users_payload(body: dict):
    """Нормализовать payload POST /sync ({users: [{uuid, email}]} или {uuids: [...]})."""
    raw_users = body.get("users")
    out = []
    seen = set()
    if isinstance(raw_users, list):
        for item in raw_users:
            if not isinstance(item, dict):
                raise ValueError("user item must be an object")
            uid = str(uuid.UUID(str(item.get("uuid") or "")))
            if uid in seen:
                continue
            seen.add(uid)
            email = str(item.get("email") or f"wyx-{uid[:8]}")[:80]
            out.append({"uuid": uid, "email": email})
    elif isinstance(body.get("uuids"), list):
        for val in body["uuids"]:
            uid = str(uuid.UUID(str(val)))
            if uid in seen:
                continue
            seen.add(uid)
            out.append({"uuid": uid, "email": f"wyx-{uid[:8]}"})
    else:
        raise ValueError("expected users or uuids list")
    out.sort(key=lambda x: x["uuid"])
    return out


class NodeRuntime:
    """Хранение состояния узла, управление процессом Xray и сбор телеметрии."""

    def __init__(self, data_dir: pathlib.Path, xray_bin: str, port: int, sni: str):
        self.data_dir = data_dir
        self.xray_bin = xray_bin
        self.port = port
        self.sni = sni
        self.started_at = time.monotonic()
        self.lock = threading.Lock()
        self.proc = None
        self.stop_event = threading.Event()
        self.state_path = self.data_dir / "state.json"
        self.config_path = self.data_dir / "config.json"
        self.last_user_totals = {}
        self.last_user_active_at = {}
        self.state = {}

    def init_files(self):
        self.data_dir.mkdir(parents=True, exist_ok=True)
        if self.state_path.exists():
            self.state = json.loads(self.state_path.read_text(encoding="utf-8"))
        else:
            out = subprocess.check_output([self.xray_bin, "x25519"], text=True)
            priv, pub = parse_x25519_output(out)
            sid = secrets.token_hex(8)
            self.state = {
                "private_key": priv,
                "public_key": pub,
                "short_id": sid,
                "clients": [],
            }
            self._write_atomic(self.state_path, json.dumps(self.state, indent=2) + "\n", 0o600)

        cfg = build_xray_config(
            self.port,
            self.sni,
            self.state["private_key"],
            self.state["short_id"],
            self.state.get("clients", []),
        )
        self._write_atomic(self.config_path, json.dumps(cfg, indent=2) + "\n", 0o600)

    def ensure_tls_cert(self):
        crt = self.data_dir / "agent.crt"
        key = self.data_dir / "agent.key"
        if crt.exists() and key.exists():
            return crt, key
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(key), "-out", str(crt), "-days", "3650",
                "-subj", "/CN=bypen-node-agent",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        os.chmod(key, 0o600)
        os.chmod(crt, 0o644)
        return crt, key

    def _write_atomic(self, target: pathlib.Path, content: str, mode: int):
        fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=str(target.parent))
        try:
            os.fchmod(fd, mode)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(content)
            os.replace(tmp, target)
        finally:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass

    def xray_version(self):
        try:
            out = subprocess.check_output([self.xray_bin, "version"], text=True, timeout=5)
            return out.splitlines()[0].strip() if out else ""
        except Exception:
            return ""

    def start_xray(self):
        with self.lock:
            self._start_xray_locked()

    def _start_xray_locked(self):
        if self.proc and self.proc.poll() is None:
            return
        self.proc = subprocess.Popen([self.xray_bin, "run", "-config", str(self.config_path)])

    def restart_xray_locked(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=3)
        self._start_xray_locked()

    def supervise_loop(self):
        while not self.stop_event.wait(2):
            with self.lock:
                if self.proc and self.proc.poll() is not None and not self.stop_event.is_set():
                    print(f"[agent] xray exited ({self.proc.returncode}), restarting...", flush=True)
                    self._start_xray_locked()

    def stop(self):
        self.stop_event.set()
        with self.lock:
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.proc.kill()

    def info(self):
        with self.lock:
            return {
                "public_key": self.state["public_key"],
                "short_id": self.state["short_id"],
                "port": self.port,
                "sni": self.sni,
                "fingerprint": "chrome",
                "flow": "",
                "xray_version": self.xray_version(),
                "users_count": len(self.state.get("clients", [])),
                "uptime_s": int(time.monotonic() - self.started_at),
            }

    def sync_users(self, users: list):
        with self.lock:
            cur = sorted(
                [{"uuid": str(uuid.UUID(c["uuid"])), "email": c.get("email", "")} for c in self.state.get("clients", [])],
                key=lambda x: x["uuid"],
            )
            if cur == users:
                return {"status": "unchanged", "count": len(users)}

            new_cfg = build_xray_config(
                self.port,
                self.sni,
                self.state["private_key"],
                self.state["short_id"],
                users,
            )
            fd, tmp = tempfile.mkstemp(prefix=".cfg-", suffix=".json", dir=str(self.data_dir))
            try:
                os.fchmod(fd, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    f.write(json.dumps(new_cfg, indent=2) + "\n")
                subprocess.run(
                    [self.xray_bin, "run", "-test", "-config", tmp],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                )
                old_cfg = self.config_path.read_text(encoding="utf-8")
                os.replace(tmp, self.config_path)
                try:
                    self.restart_xray_locked()
                except Exception:
                    self._write_atomic(self.config_path, old_cfg, 0o600)
                    self.restart_xray_locked()
                    raise
                self.state["clients"] = users
                self._write_atomic(self.state_path, json.dumps(self.state, indent=2) + "\n", 0o600)
                return {"status": "updated", "count": len(users)}
            finally:
                try:
                    os.unlink(tmp)
                except FileNotFoundError:
                    pass

    def _mem_pct(self):
        try:
            info = {}
            for line in pathlib.Path("/proc/meminfo").read_text().splitlines():
                k, v = line.split(":", 1)
                info[k] = int(v.strip().split()[0])
            total = info.get("MemTotal") or 0
            avail = info.get("MemAvailable", info.get("MemFree", 0))
            return round((total - avail) * 100 / total, 1) if total else None
        except Exception:
            return None

    def _load1(self):
        try:
            return round(os.getloadavg()[0], 2)
        except Exception:
            return None

    def stats(self):
        rx_bytes = 0
        tx_bytes = 0
        per_user = {}
        try:
            res = subprocess.run(
                [self.xray_bin, "api", "statsquery", f"--server=127.0.0.1:{API_PORT}"],
                capture_output=True,
                text=True,
                timeout=4,
            )
            if res.returncode == 0:
                rx_bytes, tx_bytes, per_user = parse_stats_json(res.stdout)
        except Exception:
            pass

        now = time.monotonic()
        online_emails = []
        with self.lock:
            for email, counts in per_user.items():
                tot = counts["up"] + counts["down"]
                prev = self.last_user_totals.get(email)
                if prev is not None and tot > prev:
                    self.last_user_active_at[email] = now
                self.last_user_totals[email] = tot
                active = (now - self.last_user_active_at.get(email, -1e9)) <= ONLINE_WINDOW_SEC
                counts["online"] = active
                if active:
                    online_emails.append(email)
            users_count = len(self.state.get("clients", []))

        usage = shutil.disk_usage(self.data_dir)
        disk_pct = int(round(usage.used * 100 / usage.total)) if usage.total else None
        disk_free_gb = round(usage.free / (1024 ** 3), 2)
        return {
            "uptime_s": int(now - self.started_at),
            "load1": self._load1(),
            "mem_pct": self._mem_pct(),
            "disk_pct": disk_pct,
            "disk_free_gb": disk_free_gb,
            "users_count": users_count,
            "rx_bytes": rx_bytes,
            "tx_bytes": tx_bytes,
            "online_emails": sorted(online_emails),
            "per_user": per_user,
        }


def make_handler(runtime: NodeRuntime, token: str):
    class AgentHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def _authorized(self):
            hdr = str(self.headers.get("Authorization") or "")
            if not hdr.startswith("Bearer "):
                return False
            supplied = hdr[7:].strip()
            return bool(token) and hmac.compare_digest(supplied, token)

        def _send_json(self, code: int, payload: dict):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            if not self._authorized():
                self.send_response(404)
                self.end_headers()
                return
            path = self.path.split("?", 1)[0]
            if path == "/info":
                self._send_json(200, runtime.info())
            elif path == "/stats":
                self._send_json(200, runtime.stats())
            else:
                self._send_json(404, {"error": "not found"})

        def do_POST(self):
            if not self._authorized():
                self.send_response(404)
                self.end_headers()
                return
            path = self.path.split("?", 1)[0]
            if path != "/sync":
                self._send_json(404, {"error": "not found"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > 2 * 1024 * 1024:
                    raise ValueError("invalid content length")
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if not isinstance(body, dict):
                    raise ValueError("body must be JSON object")
                users = normalize_users_payload(body)
                result = runtime.sync_users(users)
                self._send_json(200, result)
            except Exception as e:
                self._send_json(400, {"error": str(e)})

    return AgentHandler


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    if not AGENT_TOKEN:
        print("NODE_AGENT_TOKEN is required", file=sys.stderr)
        sys.exit(1)

    rt = NodeRuntime(DATA_DIR, XRAY_BIN, XRAY_PORT, REALITY_SNI)
    rt.init_files()
    rt.start_xray()

    sup = threading.Thread(target=rt.supervise_loop, daemon=True)
    sup.start()

    httpd = ThreadingHTTPServer(("0.0.0.0", AGENT_PORT), make_handler(rt, AGENT_TOKEN))
    if AGENT_TLS:
        crt, key = rt.ensure_tls_cert()
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(certfile=str(crt), keyfile=str(key))
        httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)

    def _shutdown(_sig, _frame):
        rt.stop()
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)
    print(f"[agent] listening on :{AGENT_PORT} (xray :{XRAY_PORT}, sni={REALITY_SNI})", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
