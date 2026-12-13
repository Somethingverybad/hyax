#!/usr/bin/env python3
"""Генератор tar.gz-бандла Docker-узла Бупеня для развёртывания на новом сервере."""
import argparse
import os
import pathlib
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

from chat.vpn_agent import build_bundle_tar_gz  # noqa: E402


def main():
    p = argparse.ArgumentParser(description="Собрать bypen-node-bundle.tar.gz")
    p.add_argument("--token", default=os.getenv("VPN_NODE_AGENT_TOKEN", ""), help="NODE_AGENT_TOKEN")
    p.add_argument("--xray-port", type=int, default=int(os.getenv("VPN_NODE_DEFAULT_PORT", "8444")))
    p.add_argument("--agent-port", type=int, default=int(os.getenv("VPN_NODE_AGENT_PORT", "8445")))
    p.add_argument("--sni", default=os.getenv("VPN_NODE_DEFAULT_SNI", "dl.google.com"))
    p.add_argument("--diwatch-ip", default=os.getenv("VPN_DIWATCH_IP", ""))
    p.add_argument("--output", default="bypen-node-bundle.tar.gz")
    args = p.parse_args()

    if not args.token.strip():
        print("Ошибка: передайте --token или задайте VPN_NODE_AGENT_TOKEN", file=sys.stderr)
        sys.exit(1)

    data = build_bundle_tar_gz(
        token=args.token.strip(),
        xray_port=args.xray_port,
        agent_port=args.agent_port,
        sni=args.sni,
        diwatch_ip=args.diwatch_ip,
    )
    out = pathlib.Path(args.output)
    out.write_bytes(data)
    print(f"Готово: {out} ({len(data)} байт)")


if __name__ == "__main__":
    main()
