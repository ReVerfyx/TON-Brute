#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -x .venv/bin/python ]; then
  echo "Сначала запустите ./setup.sh"
  exit 1
fi
if [ ! -f dist/auto-bridge.js ]; then
  echo "Модуль TON не собран. Запустите ./setup.sh заново."
  exit 1
fi

HOST="${TONFINDER_HOST:-127.0.0.1}"
PORT="${TONFINDER_PORT:-5000}"
echo "TONfinder: http://${HOST}:${PORT}"
exec .venv/bin/python app.py
