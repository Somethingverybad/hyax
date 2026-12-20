#!/bin/sh
cd "$(dirname "$0")" || exit 1
exec /usr/bin/python3 -B probe.py --group 244394835 "$@"
