"""Install a WYX community key through the radio project's pinned SSH host."""
from getpass import getpass
from pathlib import Path
import re
import subprocess
import sys
import warnings

from probe import vk_api

INSTALL = """
import os,re,sys,tempfile,pathlib
root = pathlib.Path.home()/'.config/wyx-radio'
target = root/'bridge.env'
old = target.read_text().splitlines()
key = sys.stdin.read()
if not re.fullmatch(r'[A-Za-z0-9._-]{30,1024}',key) or not any(x.startswith('WYX_BRIDGE_TOKEN=') for x in old):
    sys.exit(1)
if any(x.startswith('VK_COMMUNITY_TOKEN=') for x in old):
    sys.exit(2)
with tempfile.NamedTemporaryFile(mode='w', dir=root, delete=False) as f:
    f.write(chr(10).join(old+['VK_COMMUNITY_TOKEN='+key,'WYX_BRIDGE_ENABLED=1','']))
os.replace(f.name,target)
"""


def main():
    if not sys.stdin.isatty():
        sys.exit("Запустите из Терминала.")
    warnings.simplefilter("error")
    print("Настройка @vk_bridge. Ключ будет сохранён на сервере радио для сообщества 244394835.")
    token = getpass("Ключ сообщества ВК (ввод скрыт): ").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{30,1024}", token):
        sys.exit("Проверьте формат ключа.")
    config = vk_api("groups.getLongPollSettings", token, group_id=244394835)
    if not config.get("is_enabled") or not config.get("events", {}).get("message_new"):
        sys.exit("Проверьте настройки Long Poll и входящие сообщения.")
    vk_api("groups.getLongPollServer", token, group_id=244394835)
    location = Path.home() / "project/yandex-music/.local/wyx-radio"
    import shlex
    result = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
                             "-o", "IdentitiesOnly=yes", "-o", "UserKnownHostsFile=" + str(location/"known_hosts"),
                             "-i", str(location/"id_ed25519"), "wyx-radio@194.164.245.144",
                             "python3 -c " + shlex.quote(INSTALL)], input=token.encode(), capture_output=True)
    if result.returncode:
        sys.exit("Не удалось сохранить ключ. Уже настроенный ключ не заменяется.")
    print("Ключ проверен и сохранён. Окно можно закрыть.")


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        sys.exit("Настройка прервана. Проверьте подключение и ключ.")
