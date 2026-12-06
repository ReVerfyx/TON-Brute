from __future__ import annotations

import json
import os
import signal
import subprocess
import time
from pathlib import Path
from typing import Any

import requests

from app import (
    DEFAULT_VERSIONS,
    _format_telegram_message,
    _all_api_keys,
    _is_alive_wallet,
    _load_settings,
    _parse_words,
    _normalize_versions,
)


BASE_DIR = Path(__file__).resolve().parent
BRIDGE_PATH = BASE_DIR / "dist" / "auto-bridge.js"


def send_telegram(token: str, chat_id: str, text: str) -> bool:
    try:
        r = requests.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={
                "chat_id": chat_id,
                "text": text,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            },
            timeout=15,
        )
        return r.ok
    except requests.RequestException:
        return False


def fmt_stats(stats: dict) -> str:
    runtime = time.time() - stats["start_ts"]
    hours = runtime / 3600
    rate = stats["total"] / hours if hours else 0
    lines = [
        "<b>📊 Статистика</b>\n",
        f"Проверено: {stats['total']:,}",
        f"С балансом: {stats['funded']:,}",
        f"Всего TON: {stats['total_ton']:.6f}",
        f"Скорость: {rate:.0f}/час",
        f"Время работы: {runtime / 3600:.1f} ч",
    ]
    return "\n".join(lines)


def main() -> None:
    print("=== TONfinder Scanner Service ===")
    print()

    settings = _load_settings()
    token = (os.environ.get("TONFINDER_BOT_TOKEN") or settings.get("bot_token", "")).strip()
    user_id = (os.environ.get("TONFINDER_USER_ID") or settings.get("user_id", "")).strip()
    notify_raw = os.environ.get("TONFINDER_NOTIFY_ENABLED", "").strip()
    if notify_raw:
        notify_enabled = notify_raw.lower() in ("1", "true", "yes")
    else:
        notify_enabled = bool(settings.get("notify_enabled", False))
    keys = _all_api_keys(settings)
    env_keys = os.environ.get("TONFINDER_API_KEYS", "")
    extra_keys = [key.strip() for key in env_keys.replace(",", "\n").split("\n") if key.strip()]
    if extra_keys:
        keys = extra_keys + [key for key in keys if key not in extra_keys]
    legacy_key = os.environ.get("TONCENTER_API_KEY", "").strip()
    if legacy_key and legacy_key not in keys:
        keys.insert(0, legacy_key)
    api_key = keys[0] if keys else ""
    scanner_env = dict(os.environ)
    if keys:
        scanner_env["TONFINDER_API_KEYS"] = ",".join(keys)

    network = str(settings.get("scan_network", "mainnet"))
    if network not in {"mainnet", "testnet"}:
        network = "mainnet"
    versions = _normalize_versions(settings.get("wallet_versions"))
    if not versions:
        versions = _normalize_versions(DEFAULT_VERSIONS)
    versions_arg = ",".join(versions)
    words = ",".join(_parse_words(settings.get("scan_words", "24")) or ["24"])

    max_checks = str(settings.get("scan_max_checks", "0") or "0")
    if os.environ.get("TONFINDER_MAX_CHECKS", "").strip():
        max_checks = os.environ["TONFINDER_MAX_CHECKS"].strip()

    try:
        stats_interval = int(
            os.environ.get("TONFINDER_STATS_INTERVAL", "0")
            or settings.get("stats_interval", 1000)
            or 1000
        )
    except (TypeError, ValueError):
        stats_interval = 1000
    stats_interval = max(1, stats_interval)

    if not token or not user_id:
        print("  [WARN] Bot token или User ID не настроены.")
        print("  Сообщения в Telegram отправляться не будут.")
    print(f"  Уведомления Telegram: {'ON' if notify_enabled else 'OFF'}")
    print(f"  Сеть: {network} | версии: {versions_arg} | слов: {words} | ключей: {len(keys)} | лимит: {max_checks}")

    restart_delay = 3
    shutdown = False

    def handle_sig(_sig, _frame):
        nonlocal shutdown
        if shutdown:
            return
        shutdown = True
        print("\n[STOP] Остановка...")

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    while not shutdown:
        stats = {
            "total": 0,
            "funded": 0,
            "total_ton": 0.0,
            "start_ts": time.time(),
            "last_stats_idx": 0,
        }

        args = [
            "node",
            str(BRIDGE_PATH),
            network,
            api_key,
            max_checks,
            versions_arg,
            "0",
            "0",
            words,
        ]

        print("[START] Запуск сканера...")
        print()

        scanner = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            cwd=BASE_DIR,
            env=scanner_env,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )

        try:
            for raw_line in scanner.stdout:
                if shutdown:
                    scanner.terminate()
                    break

                line = raw_line.strip()
                if not line:
                    continue

                try:
                    data = json.loads(line)
                except json.JSONDecodeError:
                    continue

                msg_type = data.get("type")

                if msg_type == "started":
                    api_k = "да" if data.get("apiKey") else "нет"
                    print(f"  [OK] Сканер запущен | network={data.get('network')} | api_key={api_k}")
                    if data.get("nonce"):
                        print(f"  [i] Nonce: {data['nonce']} (продолжаем)")

                elif msg_type == "result":
                    stats["total"] += 1
                    wallets = data.get("wallets", []) or []
                    funded = [w for w in wallets if _is_alive_wallet(w)]

                    if (data.get("hasBalance") or data.get("hasAssets")) and funded:
                        stats["funded"] += 1
                        funded_ton = 0.0
                        for w in funded:
                            try:
                                funded_ton += float(w.get("balanceTon", 0) or 0)
                            except (ValueError, TypeError):
                                pass
                        stats["total_ton"] += funded_ton

                        if notify_enabled and token and user_id:
                            msg = _format_telegram_message(
                                funded,
                                network,
                                settings,
                                data.get("mnemonic", ""),
                            )
                            ok = send_telegram(token, user_id, msg)
                            print("  [TG] Сообщение отправлено" if ok else "  [TG] Сообщение не отправлено")

                        kind = "баланс" if data.get("hasBalance") else "активность"
                        print(
                            f"  [FUND] #{data.get('index', 0)} Найден живой кошелёк ({kind})! "
                            f"{funded_ton} TON | {data.get('mnemonic', '')[:40]}..."
                        )

                    if stats["total"] % 100 == 0:
                        elapsed = time.time() - stats["start_ts"]
                        rate = stats["total"] / (elapsed / 3600) if elapsed > 0 else 0
                        print(f"  [STAT] {stats['total']:,} проверено | {stats['funded']} живых | {rate:.0f}/час")

                    if stats["total"] % stats_interval == 0 and stats["total"] > stats["last_stats_idx"]:
                        stats["last_stats_idx"] = stats["total"]
                        if notify_enabled and token and user_id:
                            ok = send_telegram(token, user_id, fmt_stats(stats))
                            print("  [TG] Статистика отправлена" if ok else "  [TG] Статистика не отправлена")

                elif msg_type == "progress":
                    print(
                        f"  [i] Прогресс: {data.get('checked', 0)} проверено | "
                        f"{data.get('found', 0)} найдено | интервал: {data.get('intervalMs', '?')} мс"
                    )

                elif msg_type == "error":
                    print(f"  [WARN] Ошибка сканера: {data.get('error', '')}")

                elif msg_type == "rate_limited":
                    print(f"  [RATE] Лимит запросов: пауза {data.get('backoffMs', '?')} мс")

                elif msg_type == "stopped":
                    print(f"  [STOP] Сканер остановлен: {data.get('reason', '')}")

                elif msg_type == "fatal":
                    print(f"  [FATAL] {data.get('error', '')}")

        except Exception as e:
            print(f"  [ERR] Ошибка чтения: {e}")
        finally:
            if scanner.poll() is None:
                scanner.terminate()
                try:
                    scanner.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    scanner.kill()
                    scanner.wait()

            stderr_out = scanner.stderr.read()
            if stderr_out:
                for line in stderr_out.strip().split("\n"):
                    line = line.strip()
                    if line:
                        print(f"  [STDERR] {line}")

        if not shutdown:
            print(f"  [RESTART] Перезапуск через {restart_delay} сек...")
            time.sleep(restart_delay)

    print("[EXIT] TONfinder остановлен")


if __name__ == "__main__":
    main()
