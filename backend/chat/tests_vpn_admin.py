"""Тесты админки Бупеня, Docker-агента узла, генератора бандла и env-конфигурации."""
import http.client
import io
import json
import os
import pathlib
import sys
import tarfile
import tempfile
import threading
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from chat.models import Profile, VpnAccess, VpnNode, VpnNodeSample, VpnReport
from chat.vpn_node_bundle import agent as node_agent


class VpnNodeAgentUnitTests(TestCase):
    def test_parse_x25519_both_formats(self):
        new_out = "PrivateKey: priv123\nPassword (PublicKey): pub456\nHash32: h789\n"
        self.assertEqual(node_agent.parse_x25519_output(new_out), ("priv123", "pub456"))

        old_out = "Private key: priv_old\nPublic key: pub_old\n"
        self.assertEqual(node_agent.parse_x25519_output(old_out), ("priv_old", "pub_old"))

    def test_build_xray_config_and_parse_stats(self):
        uid = str(uuid.uuid4())
        cfg = node_agent.build_xray_config(8444, "dl.google.com", "priv", "abcd1234", [{"uuid": uid, "email": "wyx-alice"}])
        self.assertEqual(cfg["inbounds"][0]["port"], 8444)
        self.assertEqual(cfg["inbounds"][0]["settings"]["clients"][0]["id"], uid)
        self.assertEqual(cfg["inbounds"][0]["settings"]["clients"][0]["email"], "wyx-alice")
        self.assertEqual(cfg["inbounds"][0]["streamSettings"]["realitySettings"]["target"], "dl.google.com:443")

        raw_stats = json.dumps({
            "stat": [
                {"name": "inbound>>>vless-reality>>>traffic>>>uplink", "value": 100},
                {"name": "inbound>>>vless-reality>>>traffic>>>downlink", "value": 250},
                {"name": "user>>>wyx-alice>>>traffic>>>uplink", "value": 40},
                {"name": "user>>>wyx-alice>>>traffic>>>downlink", "value": 120},
            ]
        })
        rx, tx, per_user = node_agent.parse_stats_json(raw_stats)
        self.assertEqual((rx, tx), (100, 250))
        self.assertEqual(per_user["wyx-alice"], {"up": 40, "down": 120})

    def test_agent_http_auth_info_and_sync(self):
        with tempfile.TemporaryDirectory() as tmp:
            rt = node_agent.NodeRuntime(pathlib.Path(tmp), "/bin/echo", 8444, "dl.google.com")
            rt.state = {"private_key": "p", "public_key": "pub_key_1", "short_id": "01020304", "clients": []}
            rt.config_path.write_text("{}", encoding="utf-8")
            rt.state_path.write_text(json.dumps(rt.state), encoding="utf-8")

            server = node_agent.ThreadingHTTPServer(("127.0.0.1", 0), node_agent.make_handler(rt, "secret-tok"))
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                # Без токена -> 404
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                conn.request("GET", "/info")
                self.assertEqual(conn.getresponse().status, 404)
                conn.close()

                # С токеном -> /info 200
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                conn.request("GET", "/info", headers={"Authorization": "Bearer secret-tok"})
                r = conn.getresponse()
                self.assertEqual(r.status, 200)
                info = json.loads(r.read().decode())
                self.assertEqual(info["public_key"], "pub_key_1")
                self.assertEqual(info["short_id"], "01020304")
                conn.close()

                # /sync с моком xray run -test и restart_xray_locked
                uid = str(uuid.uuid4())
                with patch("chat.vpn_node_bundle.agent.subprocess.run") as m_run, \
                     patch.object(rt, "restart_xray_locked") as m_restart:
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                    body = json.dumps({"users": [{"uuid": uid, "email": "wyx-bob"}]})
                    conn.request("POST", "/sync", body=body, headers={
                        "Authorization": "Bearer secret-tok",
                        "Content-Type": "application/json",
                    })
                    r = conn.getresponse()
                    self.assertEqual(r.status, 200)
                    res = json.loads(r.read().decode())
                    self.assertEqual(res, {"status": "updated", "count": 1})
                    m_run.assert_called_once()
                    m_restart.assert_called_once()
                    conn.close()

                    # Повторный вызов тем же списком -> unchanged
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                    conn.request("POST", "/sync", body=body, headers={
                        "Authorization": "Bearer secret-tok",
                        "Content-Type": "application/json",
                    })
                    r = conn.getresponse()
                    self.assertEqual(json.loads(r.read().decode()), {"status": "unchanged", "count": 1})
                    conn.close()
            finally:
                server.shutdown()
                server.server_close()


class AdminVpnApiTests(TestCase):
    def setUp(self):
        self.admin_user = User.objects.create_user(username="adm", password="pw")
        self.admin_prof = Profile.objects.create(user=self.admin_user, username="adm", role="admin")
        self.regular_user = User.objects.create_user(username="usr", password="pw")
        self.regular_prof = Profile.objects.create(user=self.regular_user, username="usr", role="")
        self.acc = VpnAccess.objects.create(profile=self.regular_prof, enabled=True, last_app="ios 0.1.0 (36)")

        self.node = VpnNode.objects.create(
            slug="nl-test",
            name="NL тест · Reality",
            kind=VpnNode.KIND_REALITY,
            host="198.51.100.10",
            port=443,
            sni="dl.google.com",
            public_key="pbk1",
            short_id="0102",
            ok=True,
            rtt_ms=95,
            checked_at=timezone.now(),
        )

        self.client_admin = APIClient()
        self.client_admin.force_authenticate(user=self.admin_user)
        self.client_user = APIClient()
        self.client_user.force_authenticate(user=self.regular_user)

    def test_permissions_denied_for_non_admin(self):
        self.assertEqual(self.client_user.get("/api/admin/vpn/overview/").status_code, 403)
        self.assertEqual(self.client_user.post("/api/admin/vpn/nodes/", {}, format="json").status_code, 403)
        self.assertEqual(self.client_user.get("/api/admin/vpn/bundle/").status_code, 403)

    def test_overview_online_and_errors(self):
        now = timezone.now()
        VpnReport.objects.create(access=self.acc, node=self.node, ok=True, rtt_ms=210, net="wifi", app="ios 0.1.0 (36)", at=now - timedelta(minutes=2))
        VpnReport.objects.create(access=self.acc, node=self.node, ok=False, error="timeout", net="cell", at=now - timedelta(minutes=25))
        VpnNodeSample.objects.create(node=self.node, at=now - timedelta(minutes=1), ok=True, rtt_ms=95, active_users=1)

        r = self.client_admin.get("/api/admin/vpn/overview/?range=24h")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(d["summary"]["online_now"], 1)
        self.assertEqual(d["summary"]["nodes_alive"], 1)
        self.assertEqual(len(d["online"]), 1)
        self.assertEqual(d["online"][0]["username"], "usr")
        self.assertEqual(d["online"][0]["node_name"], "NL тест · Reality")
        self.assertEqual(d["nodes"][0]["uptime_24h"], 100.0)
        self.assertEqual(len(d["recent_errors"]), 1)
        self.assertEqual(d["recent_errors"][0]["error"], "timeout")

    def test_create_node_auto_agent_and_actions(self):
        with patch.dict(os.environ, {"VPN_NODE_AGENT_TOKEN": "tok-123"}), \
             patch("chat.vpn_admin.fetch_info", return_value={
                 "public_key": "pbk_new", "short_id": "sid_new", "port": 8444,
                 "sni": "dl.google.com", "fingerprint": "chrome", "flow": "",
             }) as m_info, \
             patch("chat.vpn_admin.sync_node_users", return_value={"status": "updated", "count": 1}) as m_sync, \
             patch("chat.vpn_admin.poll_node_stats", return_value={"disk_pct": 22, "rx_bytes": 100}), \
             patch("chat.vpn_admin.probe", return_value=(True, 180, "")), \
             patch("chat.vpn_admin.resolve", return_value=["203.0.113.5"]):
            r = self.client_admin.post(
                "/api/admin/vpn/nodes/",
                {"host": "203.0.113.5", "name": "Германия · Reality"},
                format="json",
            )
        self.assertEqual(r.status_code, 201)
        m_info.assert_called_once()
        m_sync.assert_called_once()
        node_d = r.json()["node"]
        self.assertEqual(node_d["slug"], "germaniya-reality")
        self.assertEqual(node_d["public_key"], "pbk_new")
        self.assertEqual(node_d["agent_url"], "https://203.0.113.5:8445")
        self.assertTrue(node_d["ok"])

        nid = node_d["id"]
        # PATCH
        with patch("chat.vpn_admin.resolve", return_value=["203.0.113.5"]):
            rp = self.client_admin.patch(f"/api/admin/vpn/nodes/{nid}/", {"enabled": False, "weight": 30}, format="json")
        self.assertEqual(rp.status_code, 200)
        self.assertFalse(rp.json()["node"]["enabled"])
        self.assertEqual(rp.json()["node"]["weight"], 30)

        # Action probe + sync
        with patch("chat.vpn_admin.probe", return_value=(True, 150, "")), \
             patch("chat.vpn_admin.resolve", return_value=["203.0.113.5"]):
            ra = self.client_admin.post(f"/api/admin/vpn/nodes/{nid}/action/", {"action": "probe"}, format="json")
        self.assertEqual(ra.status_code, 200)
        self.assertEqual(ra.json()["node"]["rtt_ms"], 150)

        with patch("chat.vpn_admin.sync_node_users", return_value={"status": "unchanged", "count": 1}), \
             patch("chat.vpn_admin.poll_node_stats", return_value={"disk_pct": 23}):
            rs = self.client_admin.post(f"/api/admin/vpn/nodes/{nid}/action/", {"action": "sync"}, format="json")
        self.assertEqual(rs.status_code, 200)
        self.assertEqual(rs.json()["sync"]["status"], "unchanged")

        # DELETE
        rd = self.client_admin.delete(f"/api/admin/vpn/nodes/{nid}/")
        self.assertEqual(rd.status_code, 200)
        self.assertFalse(VpnNode.objects.filter(pk=nid).exists())

    def test_bundle_endpoint_and_vpn_seed_env(self):
        with patch.dict(os.environ, {"VPN_NODE_AGENT_TOKEN": ""}):
            r_err = self.client_admin.get("/api/admin/vpn/bundle/")
            self.assertEqual(r_err.status_code, 400)

        with patch.dict(os.environ, {"VPN_NODE_AGENT_TOKEN": "bundle-tok-xyz"}):
            r_ok = self.client_admin.get("/api/admin/vpn/bundle/?xray_port=9444&agent_port=9445&sni=example.com")
            self.assertEqual(r_ok.status_code, 200)
            self.assertEqual(r_ok["Content-Type"], "application/gzip")
            with tarfile.open(fileobj=io.BytesIO(r_ok.content), mode="r:gz") as tf:
                names = set(tf.getnames())
                self.assertEqual(names, {"Dockerfile", "agent.py", "docker-compose.yml", "deploy.sh", "README.md", ".env"})
                env_txt = tf.extractfile(".env").read().decode()
                self.assertIn("NODE_AGENT_TOKEN=bundle-tok-xyz", env_txt)
                self.assertIn("XRAY_PORT=9444", env_txt)
                self.assertIn("AGENT_PORT=9445", env_txt)
                self.assertIn("REALITY_SNI=example.com", env_txt)

        # vpn_seed без env ничего не создаёт и не падает
        out = io.StringIO()
        with patch.dict(os.environ, {}, clear=False):
            for k in ("VPN_SEED_BRIDGE_HOST", "VPN_SEED_NL_HOST", "VPN_SEED_REALITY_PBK", "VPN_SEED_REALITY_SID"):
                os.environ.pop(k, None)
            call_command("vpn_seed", stdout=out)
        self.assertIn("VPN_SEED_BRIDGE_HOST", out.getvalue())

    def test_standalone_admin_page_and_session_auth(self):
        from django.test import Client

        web = Client()
        r_redir = web.get("/admin/bypen")
        self.assertEqual(r_redir.status_code, 302)
        self.assertEqual(r_redir["Location"], "/admin/bypen/")

        r_page = web.get("/admin/bypen/")
        self.assertEqual(r_page.status_code, 200)
        self.assertIn("text/html", r_page["Content-Type"])
        self.assertIn("csrftoken", r_page.cookies)
        self.assertIn("Бупень · Мониторинг", r_page.content.decode("utf-8"))

        # Сессионная авторизация Django Admin без Bearer-токена
        web.force_login(self.admin_user)
        r_api = web.get("/api/admin/vpn/overview/")
        self.assertEqual(r_api.status_code, 200)
        self.assertEqual(r_api.json()["summary"]["nodes_alive"], 1)
