#!/usr/bin/env bash
# Запускает TONfinder в фоне (переживает закрытие SSH-сессии).
# Лог: logs/tonfinder-<дата>.log
# Остановить: ./stop.sh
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

mkdir -p logs
LOG="logs/tonfinder-$(date +%Y%m%d-%H%M%S).log"
nohup .venv/bin/python app.py >> "$LOG" 2>&1 &
PID=$!

sleep 2
if kill -0 "$PID" 2>/dev/null; then
  echo "TONfinder запущен в фоне. PID: $PID"
  echo "Лог: $LOG"
  echo "Остановить: ./stop.sh"
  echo "--- начало лога ---"
  tail -n 20 "$LOG" || true
else
  echo "Не удалось запустить TONfinder. Лог:"
  tail -n 40 "$LOG" || true
  exit 1
fi
