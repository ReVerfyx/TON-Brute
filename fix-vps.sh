#!/usr/bin/env bash
# Один запуск: обновляет TON-Brute, находит рабочий node, чинит systemd и проверяет SSE.
# Запуск:  curl -fsSL https://raw.githubusercontent.com/ReVerfyx/TON-Brute/master/fix-vps.sh | sudo bash
set -u

say() { printf '%s\n' "$*"; }
hr()  { printf '%s\n' "------------------------------------------------------------"; }

if [ "$(id -u)" -ne 0 ]; then
  say "Запусти от root:  sudo bash fix-vps.sh"
  exit 1
fi

REPO="${REPO:-}"
if [ -z "$REPO" ]; then
  for d in /root/TON-Brute "$HOME/TON-Brute" /opt/TON-Brute; do
    if [ -f "$d/app.py" ]; then REPO="$d"; break; fi
  done
fi
if [ -z "$REPO" ] || [ ! -f "$REPO/app.py" ]; then
  say "Не нашёл каталог TON-Brute (app.py). Запусти так: REPO=/путь/к/TON-Brute bash fix-vps.sh"
  exit 1
fi
say "Каталог: $REPO"
cd "$REPO" || exit 1

if [ -d .git ]; then
  say "Обновляю код с форка ReVerfyx..."
  if ! git remote get-url myfork >/dev/null 2>&1; then
    git remote add myfork https://github.com/ReVerfyx/TON-Brute.git 2>/dev/null || true
  fi
  if git fetch --quiet myfork master 2>/dev/null && git merge --ff-only myfork/master >/dev/null 2>&1; then
    say "Код обновлён: $(git log --oneline -1)"
  else
    say "git не обновился автоматически (локальные правки/сеть). Продолжаю с текущим кодом."
  fi
else
  say "Это не git-репозиторий — обновление кода пропущено."
fi

PY="$REPO/.venv/bin/python"
if [ ! -x "$PY" ]; then PY="$(command -v python3 || true)"; fi
if [ -z "$PY" ]; then
  say "Python не найден. Установи python3 и повтори."
  exit 1
fi

NODE=""
NODE_VER=""
for c in "$HOME"/.nvm/versions/node/*/bin/node /root/.nvm/versions/node/*/bin/node \
         "$(command -v node 2>/dev/null || true)" \
         /usr/local/bin/node /opt/node/bin/node /usr/local/node/bin/node /usr/bin/node; do
  [ -n "$c" ] || continue
  [ -x "$c" ] || continue
  v="$("$c" --version 2>/dev/null)" || continue
  case "$v" in v*) ;; *) continue ;; esac
  if [ -z "$NODE" ]; then
    NODE="$c"; NODE_VER="$v"
  elif [ "$(printf '%s\n%s\n' "$NODE_VER" "$v" | sort -V | tail -1)" = "$v" ]; then
    NODE="$c"; NODE_VER="$v"
  fi
done
if [ -n "$NODE" ]; then
  say "Node: $NODE ($NODE_VER)"
  export PATH="$(dirname "$NODE"):$PATH"
  NODE_MAJOR="${NODE_VER#v}"; NODE_MAJOR="${NODE_MAJOR%%.*}"
  if [ "$NODE_MAJOR" -lt 22 ] 2>/dev/null; then
    say "Внимание: нужен Node 22+, а найден $NODE_VER. Обнови Node (nvm install 22)."
  fi
else
  say "Рабочий Node не найден. Установи Node 22:  apt install -y nodejs npm  (или nvm install 22)"
fi

NEED_BUILD=0
if [ ! -f "$REPO/dist/auto-bridge.js" ]; then
  NEED_BUILD=1
elif [ "$REPO/src/auto-bridge.ts" -nt "$REPO/dist/auto-bridge.js" ] \
  || [ "$REPO/src/recovery.ts" -nt "$REPO/dist/auto-bridge.js" ]; then
  NEED_BUILD=1
fi
if [ "$NEED_BUILD" = "1" ]; then
  say "Собираю сканер (dist/auto-bridge.js)..."
  BUILD_BACKUP=""
  if [ -d "$REPO/dist" ]; then
    BUILD_BACKUP="$(mktemp -d)"
    cp -a "$REPO/dist/." "$BUILD_BACKUP/" 2>/dev/null || true
  fi
  if command -v npm >/dev/null 2>&1; then
    if [ -x "$REPO/node_modules/.bin/tsc" ]; then
      npm run build --silent || true
    else
      (npm install --silent && npm run build --silent) || true
    fi
    if [ -f "$REPO/dist/auto-bridge.js" ]; then
      say "Сборка готова."
    else
      say "Сборка не удалась — возвращаю предыдущую dist, смотри ошибки выше."
      rm -rf "$REPO/dist"
      if [ -n "$BUILD_BACKUP" ]; then cp -a "$BUILD_BACKUP/." "$REPO/dist/"; fi
    fi
  else
    say "npm не найден. Нужен Node 22 + npm:  apt install -y nodejs npm"
  fi
  if [ -n "$BUILD_BACKUP" ]; then rm -rf "$BUILD_BACKUP"; fi
fi

if systemctl cat tonfinder.service >/dev/null 2>&1; then
  if [ -n "$NODE" ]; then
    mkdir -p /etc/systemd/system/tonfinder.service.d
    printf '[Service]\nEnvironment=TONFINDER_NODE=%s\n' "$NODE" > /etc/systemd/system/tonfinder.service.d/node.conf
    say "Прописал TONFINDER_NODE в systemd: $NODE"
  fi
  systemctl daemon-reload
  systemctl restart tonfinder
  sleep 2
  say "Статус сервиса: $(systemctl is-active tonfinder 2>/dev/null || echo unknown)"
else
  say "Юнит tonfinder не найден — перезапускаю через stop.sh/start-bg.sh."
  [ -x ./stop.sh ] && ./stop.sh || true
  [ -x ./start-bg.sh ] && ./start-bg.sh || true
  sleep 2
fi

PORT="$(cd "$REPO" && "$PY" - <<'PY' 2>/dev/null
import app
_host, port = app._server_config()
print(port)
PY
)"
[ -n "$PORT" ] || PORT=23045

say ""
say "Проверка http://127.0.0.1:$PORT/health"
curl -s --max-time 8 "http://127.0.0.1:$PORT/health"; echo
RUNNING="$(curl -s --max-time 5 "http://127.0.0.1:$PORT/api/auto/status" 2>/dev/null || true)"
case "$RUNNING" in
  *'"running":true'*)
    say "Сканер уже запущен — SSE-тест пропускаю, чтобы не мешать."
    ;;
  *)
    say "SSE (первые события, должно быть type=started):"
    curl -s -N --max-time 6 "http://127.0.0.1:$PORT/api/auto/start?network=mainnet&max_checks=0&versions=V3R2" | head -5
    curl -s -X POST --max-time 5 "http://127.0.0.1:$PORT/api/auto/stop" >/dev/null 2>&1 || true
    ;;
esac
hr
OUT_IP="$(curl -s --max-time 5 https://api.ipify.org 2>/dev/null || true)"
say "Готово. Открой на телефоне: http://${OUT_IP:-IP_СЕРВЕРА}:$PORT"
say "Если не открылось — проверь: sudo ufw allow $PORT/tcp"
