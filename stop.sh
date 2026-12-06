#!/usr/bin/env bash
# Останавливает все процессы TONfinder: веб-сервер, CLI и дочерние node-сканеры.
# Использование: ./stop.sh
set -u
cd "$(dirname "$0")" || exit 1

# ^ — чтобы не зацепить оболочку/обёртку, в чьей командной строке просто
# встречается "app.py" (например, bash -c "... python3 app.py ...").
patterns=(
  "^([^ ]*/)?python[0-9.]*(-[^ ]*)? .*app\.py"
  "^([^ ]*/)?python[0-9.]*(-[^ ]*)? .*run\.py"
  "^([^ ]*/)?node .*(auto-bridge|dist/bridge)\.js"
)

self="$$"
killed=0

for pat in "${patterns[@]}"; do
  while IFS= read -r pid; do
    [ -z "$pid" ] && continue
    [ "$pid" = "$self" ] && continue
    killed=$((killed + 1))
    echo "Останавливаю PID $pid: $pat"
    kill "$pid" 2>/dev/null || true
  done < <(pgrep -f "$pat" 2>/dev/null || true)
done

if [ "$killed" -eq 0 ]; then
  echo "Процессы TONfinder не найдены."
else
  sleep 1
  for pat in "${patterns[@]}"; do
    while IFS= read -r pid; do
      [ -z "$pid" ] && continue
      [ "$pid" = "$self" ] && continue
      echo "PID $pid не завершился, kill -9"
      kill -9 "$pid" 2>/dev/null || true
    done < <(pgrep -f "$pat" 2>/dev/null || true)
  done
  echo "Готово."
fi

if command -v ss >/dev/null 2>&1; then
  echo "Порты 5000/23045:"
  ss -tlnp 2>/dev/null | grep -E ':(5000|23045)\b' || echo "  свободны"
fi
