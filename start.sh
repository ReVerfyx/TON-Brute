#!/usr/bin/env bash
# Запуск веб-интерфейса TONfinder на IP и порту из настроек.
# По умолчанию: 0.0.0.0:23045 (доступ с телефона).
# Переопределить: TONFINDER_HOST=0.0.0.0 TONFINDER_PORT=23045 ./start.sh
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

exec .venv/bin/python app.py
