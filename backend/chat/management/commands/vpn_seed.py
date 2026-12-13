"""Начальные узлы «Сети WYX» из переменных окружения (.env).
Идемпотентно: существующие узлы не трогает, только добавляет недостающие.
Рабочие узлы управляются в БД (таблица VpnNode / админка Мониторинг → Бупень).

    python manage.py vpn_seed
"""
import os

from django.core.management.base import BaseCommand

from chat.models import VpnNode


def build_seed_nodes():
    """Собрать список начальных узлов из env; пропустить узлы без заданного host."""
    bridge_host = os.getenv("VPN_SEED_BRIDGE_HOST", "").strip()
    nl_host = os.getenv("VPN_SEED_NL_HOST", "").strip()
    pbk = os.getenv("VPN_SEED_REALITY_PBK", "").strip()
    sid = os.getenv("VPN_SEED_REALITY_SID", "").strip()

    nodes = []
    if bridge_host:
        if pbk and sid:
            nodes.append(dict(
                slug="msk-bridge-reality",
                name="Москва → NL · Reality",
                kind=VpnNode.KIND_REALITY,
                host=bridge_host,
                port=443,
                sni="dl.google.com",
                public_key=pbk,
                short_id=sid,
                fingerprint="chrome",
                flow="",
                xui_inbounds="5",
                weight=20,
                note="inbound reality через мост (VPN_SEED_BRIDGE_HOST)",
            ))
        nodes.append(dict(
            slug="msk-bridge-xhttp",
            name="Москва → NL · XHTTP",
            kind=VpnNode.KIND_XHTTP,
            host=bridge_host,
            port=443,
            sni=bridge_host,
            path="/vless-xhttp",
            mode="auto",
            alpn="h2",
            probe_url=f"https://{bridge_host}/retro-cloud/health",
            xui_inbounds="8",
            weight=15,
            note="inbound xhttp через мост (VPN_SEED_BRIDGE_HOST)",
        ))
    if nl_host and pbk and sid:
        nodes.append(dict(
            slug="nl-direct-reality",
            name="NL напрямую · Reality",
            kind=VpnNode.KIND_REALITY,
            host=nl_host,
            port=443,
            sni="dl.google.com",
            public_key=pbk,
            short_id=sid,
            fingerprint="chrome",
            flow="",
            xui_inbounds="5",
            weight=5,
            note="прямой адрес NL (VPN_SEED_NL_HOST)",
        ))
    return nodes


class Command(BaseCommand):
    help = "Добавить известные узлы Сети WYX из переменных окружения (идемпотентно)"

    def handle(self, *args, **opts):
        nodes = build_seed_nodes()
        if not nodes:
            self.stdout.write(
                "vpn_seed: задайте VPN_SEED_BRIDGE_HOST / VPN_SEED_NL_HOST и "
                "VPN_SEED_REALITY_PBK / VPN_SEED_REALITY_SID в .env (узлы также можно добавить в админке)"
            )
            return
        for d in nodes:
            n, created = VpnNode.objects.get_or_create(slug=d["slug"], defaults=d)
            self.stdout.write(f"{'+' if created else '='} {n.slug}")
