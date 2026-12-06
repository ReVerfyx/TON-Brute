#!/usr/bin/env bash
# Диагностика доступности TONfinder с телефона.
# Использование: ./doctor.sh [ПОРТ]
cd "$(dirname "$0")" || exit 1

PORT="${1:-${TONFINDER_PORT:-}}"
if [ -z "$PORT" ] && command -v python3 >/dev/null 2>&1 && [ -f settings.json ]; then
  PORT="$(python3 -c "import json;print(json.load(open('settings.json')).get('server_port') or '')" 2>/dev/null || true)"
fi
PORT="${PORT:-23045}"
HOST="${TONFINDER_HOST:-0.0.0.0}"

hr() { printf '%s\n' "------------------------------------------------------------"; }
say() { printf '%s\n' "$*"; }

hr
say "TONfinder doctor"
say "Порт: $PORT    Bind: $HOST"
hr

say "[0/6] Node.js и сборка сканера"
if command -v node >/dev/null 2>&1; then
  say "  node: $(command -v node) ($(node -v 2>/dev/null))"
else
  say "  node НЕ найден в PATH."
  say "  Для systemd задай в юните: Environment=TONFINDER_NODE=/полный/путь/к/node"
fi
if [ -f dist/auto-bridge.js ]; then
  say "  dist/auto-bridge.js: есть"
else
  say "  dist/auto-bridge.js: НЕТ — выполни ./setup.sh"
fi

say ""
say "[1/6] Внешний IP сервера"
PUBLIC_IP="$(curl -4 -s --max-time 4 https://api.ipify.org || true)"
if [ -n "$PUBLIC_IP" ]; then
  say "  Внешний IP: $PUBLIC_IP"
  say "  Открывать в браузере: http://$PUBLIC_IP:$PORT"
else
  say "  Не удалось узнать внешний IP (нет интернета?)."
fi

say ""
say "[2/6] Слушает ли процесс порт"
if command -v ss >/dev/null 2>&1; then
  ss -tlnp 2>/dev/null | grep -E "[:.]$PORT\b" || say "  Порт $PORT НЕ слушается."
else
  netstat -tlnp 2>/dev/null | grep -E "[:.]$PORT\b" || say "  ss/netstat не найдены."
fi

say ""
say "[3/6] Локальный ответ приложения"
LOCAL="$(curl -s --max-time 3 "http://127.0.0.1:$PORT/health" || true)"
if [ -n "$LOCAL" ]; then
  say "  127.0.0.1:$PORT -> $LOCAL"
else
  say "  Локально не отвечает. Приложение не запущено или слушает другой порт."
fi

say ""
say "[4/6] Ответ по внешнему IP (проверка NAT/hairpin)"
if [ -n "$PUBLIC_IP" ]; then
  EXT="$(curl -s --max-time 4 "http://$PUBLIC_IP:$PORT/health" || true)"
  if [ -n "$EXT" ]; then
    say "  $PUBLIC_IP:$PORT -> $EXT"
  else
    say "  По внешнему IP с самой машины не отвечает (часто это нормально при NAT)."
    say "  Главный тест — с телефона:  nc -vz $PUBLIC_IP $PORT"
  fi
fi

say ""
say "[5/6] Фаервол"
if command -v ufw >/dev/null 2>&1; then
  UFW="$(ufw status 2>/dev/null || true)"
  if printf '%s' "$UFW" | grep -qi "Status: active"; then
    say "  ufw активен:"
    printf '%s\n' "$UFW" | sed 's/^/    /'
    if printf '%s' "$UFW" | grep -qE "(^|[^0-9])$PORT/tcp"; then
      say "  Правило для $PORT/tcp найдено."
    else
      say "  НЕТ правила для $PORT/tcp. Выполни: ufw allow $PORT/tcp && ufw reload"
    fi
  else
    say "  ufw неактивен."
  fi
else
  say "  ufw не установлен."
fi
if command -v nft >/dev/null 2>&1; then
  NFT="$(nft list ruleset 2>/dev/null || true)"
  if [ -n "$NFT" ]; then
    if printf '%s' "$NFT" | grep -q "$PORT"; then
      say "  nftables: упоминание порта $PORT есть."
    else
      say "  nftables: правил для $PORT не видно (проверь, если ufw выключен)."
    fi
  fi
fi

say ""
say "[6/6] Сетевые интерфейсы и маршрут по умолчанию"
if command -v ip >/dev/null 2>&1; then
  ip -brief addr 2>/dev/null | sed 's/^/  /'
  say "  Маршрут: $(ip route get 1.1.1.1 2>/dev/null | head -1)"
else
  say "  ip не найден."
fi

hr
say "ЧТО ДЕЛАТЬ:"
say "1. Если [2] пусто  -> процесс не запущен/другой порт."
say "2. Если [3] пусто  -> запусти ./start.sh и смотри его лог."
say "3. Если [3] ок, а с телефона ERR_CONNECTION_ABORTED:"
say "   - открой TCP $PORT в ufw командой выше;"
say "   - открой TCP $PORT в security group панели провайдера;"
say "   - выключи VPN на телефоне;"
say "   - проверь, что IP в браузере совпадает с внешним из [1]."
say "4. С телефона: nc -vz $PUBLIC_IP $PORT"
hr
