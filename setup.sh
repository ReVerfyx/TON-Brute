#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

command -v node >/dev/null 2>&1 || { echo "Требуется Node.js 22+"; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "Требуется Python 3"; exit 1; }

echo "[1/3] Установка библиотек TON..."
npm install
npm run build

echo "[2/3] Подготовка окружения Python..."
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
python -m pip install --upgrade pip >/dev/null
python -m pip install -r requirements.txt

echo "[3/3] Готово. Запустите ./start.sh"
