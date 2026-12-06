from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from app import create_app


ROOT = Path(__file__).resolve().parents[1]
HAS_BRIDGE = (ROOT / "dist" / "bridge.js").exists()
HAS_CRYPTO = (ROOT / "node_modules" / "@ton" / "crypto").exists()


def csrf_client():
    app = create_app(testing=True)
    client = app.test_client()
    client.get("/")
    with client.session_transaction() as flask_session:
        token = flask_session["csrf_token"]
    return client, {"X-CSRF-Token": token}


def test_page_has_strict_security_headers():
    client, _headers = csrf_client()
    response = client.get("/")

    assert response.status_code == 200
    assert response.headers["Cache-Control"].startswith("no-store")
    assert response.headers["X-Frame-Options"] == "DENY"
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]


def test_recovery_requires_csrf():
    app = create_app(testing=True)
    response = app.test_client().post(
        "/api/recover",
        json={"mnemonic": "one two", "network": "mainnet", "offline": True},
    )
    assert response.status_code == 403


@pytest.mark.skipif(not HAS_BRIDGE, reason="нужен npm run build (dist/bridge.js)")
def test_invalid_phrase_is_rejected_without_echoing_it():
    client, headers = csrf_client()
    phrase = "one two three four five six seven eight nine ten eleven twelve"
    response = client.post(
        "/api/recover",
        json={"mnemonic": phrase, "network": "mainnet", "offline": True},
        headers=headers,
    )

    assert response.status_code == 400
    assert phrase not in response.get_data(as_text=True)


@pytest.mark.skipif(
    not (HAS_BRIDGE and HAS_CRYPTO),
    reason="нужны npm install и npm run build",
)
def test_ephemeral_valid_phrase_derives_three_wallets_offline():
    generated = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            "import {mnemonicNew} from '@ton/crypto'; process.stdout.write((await mnemonicNew(24)).join(' '));",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout

    client, headers = csrf_client()
    response = client.post(
        "/api/recover",
        json={"mnemonic": generated, "network": "mainnet", "offline": True},
        headers=headers,
    )
    payload = response.get_json()

    assert response.status_code == 200
    assert [wallet["version"] for wallet in payload["wallets"]] == ["V3R2", "V4R2", "V5R1"]
    assert all(wallet["nonBounceable"].startswith("UQ") for wallet in payload["wallets"])
    assert generated not in response.get_data(as_text=True)


def test_server_info_reports_host_and_port():
    client, _headers = csrf_client()
    response = client.get("/api/server")

    assert response.status_code == 200
    body = response.get_json()
    assert "host" in body and "port" in body
    assert isinstance(body["addresses"], list)


def test_port_check_rejects_bad_port():
    client, _headers = csrf_client()
    response = client.get("/api/server/check_port?port=99999")
    assert response.status_code == 400


def test_settings_accepts_server_host_and_port():
    from pathlib import Path

    settings_path = Path("settings.json")
    existed = settings_path.exists()
    backup = settings_path.read_bytes() if existed else None
    try:
        client, headers = csrf_client()
        response = client.post(
            "/api/settings",
            json={"notify_enabled": False, "server_host": "0.0.0.0", "server_port": "23045"},
            headers=headers,
        )
        assert response.status_code == 200
        body = response.get_json()
        assert body["server_host"] == "0.0.0.0"
        assert body["server_port"] == "23045"
    finally:
        if backup is None:
            settings_path.unlink(missing_ok=True)
        else:
            settings_path.write_bytes(backup)


def test_settings_rejects_bad_server_host():
    client, headers = csrf_client()
    response = client.post(
        "/api/settings",
        json={"notify_enabled": False, "server_host": "bad host!"},
        headers=headers,
    )
    assert response.status_code == 400


def test_settings_saves_scan_and_api_key():
    from pathlib import Path

    settings_path = Path("settings.json")
    existed = settings_path.exists()
    backup = settings_path.read_bytes() if existed else None
    try:
        client, headers = csrf_client()
        response = client.post(
            "/api/settings",
            json={
                "notify_enabled": False,
                "scan_network": "testnet",
                "scan_max_checks": "500",
                "api_key": "test-api-key-123456",
            },
            headers=headers,
        )
        assert response.status_code == 200
        body = response.get_json()
        assert body["scan_network"] == "testnet"
        assert body["scan_max_checks"] == "500"
        assert body["has_api_key"] is True
        assert "test-api-key-123456" not in response.get_data(as_text=True)

        reloaded = client.get("/api/settings").get_json()
        assert reloaded["scan_network"] == "testnet"
        assert reloaded["has_api_key"] is True
    finally:
        if backup is None:
            settings_path.unlink(missing_ok=True)
        else:
            settings_path.write_bytes(backup)


def test_settings_rejects_bad_scan_network():
    client, headers = csrf_client()
    response = client.post(
        "/api/settings",
        json={"notify_enabled": False, "scan_network": "devnet"},
        headers=headers,
    )
    assert response.status_code == 400


def test_telegram_test_requires_session():
    client = create_app(testing=True).test_client()
    response = client.post("/api/telegram/test")
    assert response.status_code == 403


def test_settings_saves_versions_and_telegram_content():
    from pathlib import Path

    settings_path = Path("settings.json")
    existed = settings_path.exists()
    backup = settings_path.read_bytes() if existed else None
    try:
        client, headers = csrf_client()
        response = client.post(
            "/api/settings",
            json={
                "notify_enabled": True,
                "wallet_versions": "V3R2,V5R1",
                "tg_send_seed": True,
                "tg_send_addresses": False,
                "tg_send_balance": False,
            },
            headers=headers,
        )
        assert response.status_code == 200
        body = response.get_json()
        assert body["wallet_versions"] == "V3R2,V5R1"
        assert body["tg_send_seed"] is True
        assert body["tg_send_addresses"] is False
        assert body["tg_send_balance"] is False
    finally:
        if backup is None:
            settings_path.unlink(missing_ok=True)
        else:
            settings_path.write_bytes(backup)


def test_settings_rejects_empty_versions():
    client, headers = csrf_client()
    response = client.post(
        "/api/settings",
        json={"notify_enabled": False, "wallet_versions": "bad,unknown"},
        headers=headers,
    )
    assert response.status_code == 400


def test_telegram_message_respects_content_options():
    from app import _format_telegram_message

    wallets = [
        {"version": "V4R2", "balanceTon": "2.5", "nonBounceable": "UQ1", "bounceable": "EQ1"}
    ]
    everything = _format_telegram_message(
        wallets,
        "mainnet",
        {"tg_send_seed": True, "tg_send_addresses": True, "tg_send_balance": True},
        "alpha beta gamma",
    )
    assert "alpha beta gamma" in everything
    assert "UQ1" in everything and "EQ1" in everything
    assert "2.5 TON" in everything

    minimal = _format_telegram_message(
        wallets,
        "mainnet",
        {"tg_send_seed": False, "tg_send_addresses": False, "tg_send_balance": False},
        "alpha beta gamma",
    )
    assert "alpha beta gamma" not in minimal
    assert "UQ1" not in minimal
    assert "2.5 TON" not in minimal


def test_default_bind_is_lan_reachable():
    import app as app_module

    assert app_module.DEFAULT_HOST == "0.0.0.0"
    assert app_module.DEFAULT_PORT == 23045


def test_start_scripts_launch_web_app_not_cli():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    sh = (root / "start.sh").read_text(encoding="utf-8")
    bat = (root / "start.bat").read_text(encoding="utf-8")
    assert "app.py" in sh and "run.py" not in sh
    assert "app.py" in bat and "run.py" not in bat


def test_load_settings_merges_env_over_file(tmp_path, monkeypatch):
    import json

    import app as app_module

    settings_file = tmp_path / "settings.json"
    settings_file.write_text(
        json.dumps(
            {
                "bot_token": "file-token",
                "server_host": "0.0.0.0",
                "server_port": "23470",
                "wallet_versions": "V3R2",
                "scan_network": "mainnet",
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(app_module, "SETTINGS_PATH", settings_file)
    monkeypatch.delenv("BOT_TOKEN", raising=False)
    monkeypatch.setenv("API_KEY", "env-key")

    data = app_module._load_settings()

    assert data["bot_token"] == "file-token"
    assert data["api_key"] == "env-key"
    assert data["server_port"] == "23470"
    assert data["wallet_versions"] == "V3R2"


def test_check_port_reports_active_port_as_self():
    import app as app_module

    client, _headers = csrf_client()
    _host, port = app_module._server_config()
    response = client.get(f"/api/server/check_port?port={port}")

    assert response.status_code == 200
    body = response.get_json()
    assert body["free"] is True
    assert "note" in body


def test_auto_start_returns_fatal_when_bridge_missing(monkeypatch, tmp_path):
    import app as app_module

    monkeypatch.setattr(app_module, "_auto_session", None)
    monkeypatch.setattr(app_module, "BRIDGE_AUTO_PATH", tmp_path / "missing.js")

    client, _headers = csrf_client()
    response = client.get("/api/auto/start")

    assert response.status_code == 200
    assert response.content_type.startswith("text/event-stream")
    assert "не собран".encode() in response.data


def test_auto_status_reports_idle(monkeypatch):
    import app as app_module

    monkeypatch.setattr(app_module, "_auto_session", None)
    client, _headers = csrf_client()
    body = client.get("/api/auto/status").get_json()

    assert body == {"running": False, "paused": False}


def test_scan_session_fans_out_to_all_clients():
    import json

    import app as app_module

    session = app_module.ScanSession("mainnet", "", 0, ["V3R2"], lambda: None)
    first = session.subscribe()
    second = session.subscribe()

    for item in (first, second):
        assert json.loads(item.get(timeout=1))["type"] == "attached"

    session.broadcast({"type": "progress", "checked": 3, "found": 0})
    for item in (first, second):
        assert json.loads(item.get(timeout=1))["checked"] == 3

    session.unsubscribe(first)
    session.broadcast({"type": "progress", "checked": 4, "found": 0})
    assert json.loads(second.get(timeout=1))["checked"] == 4
    assert first.empty()


def test_scan_session_replays_last_state_to_new_client():
    import json

    import app as app_module

    session = app_module.ScanSession("testnet", "", 0, ["V5R1"], lambda: None)
    session.broadcast({"type": "started", "intervalMs": 1200})
    client = session.subscribe()

    attached = json.loads(client.get(timeout=1))
    assert attached["network"] == "testnet"
    assert attached["versions"] == ["V5R1"]
    assert json.loads(client.get(timeout=1))["type"] == "started"
    assert session.status()["running"] is True


def test_health_reports_missing_node(monkeypatch):
    import app as app_module

    monkeypatch.setattr(app_module, "_find_node", lambda: None)
    client, _headers = csrf_client()
    body = client.get("/health").get_json()
    assert body["node_ok"] is False
    assert body["node"] is None


def test_auto_start_returns_fatal_event_when_node_missing(monkeypatch, tmp_path):
    import app as app_module

    bridge = tmp_path / "auto-bridge.js"
    bridge.write_text("// test", encoding="utf-8")
    monkeypatch.setattr(app_module, "_find_node", lambda: None)
    monkeypatch.setattr(app_module, "BRIDGE_AUTO_PATH", bridge)

    client, _headers = csrf_client()
    response = client.get("/api/auto/start")

    assert response.status_code == 200
    assert response.content_type.startswith("text/event-stream")
    assert "Node.js".encode() in response.data


def test_telegram_message_includes_assets():
    from app import _format_telegram_message

    wallets = [{
        "version": "V5R1",
        "balanceTon": "0",
        "nonBounceable": "UQa",
        "bounceable": "EQa",
        "hasHistory": True,
        "nftCount": 2,
        "nftNames": ["Box"],
        "jettonCount": 1,
        "jettonSymbols": ["USDT"],
        "lastActivity": 1700000000,
    }]
    text = _format_telegram_message(
        wallets,
        "mainnet",
        {"tg_send_seed": False, "tg_send_addresses": False, "tg_send_balance": True},
    )

    assert "история: есть" in text
    assert "NFT: 2" in text and "Box" in text
    assert "жетоны: 1" in text and "USDT" in text


def test_is_alive_wallet_detects_history_and_assets():
    from app import _is_alive_wallet

    assert _is_alive_wallet({"balanceTon": "0.1"})
    assert _is_alive_wallet({"balanceTon": "0", "hasHistory": True})
    assert _is_alive_wallet({"balanceTon": "0", "nftCount": 1})
    assert _is_alive_wallet({"balanceTon": "0", "jettonCount": 2})
    assert _is_alive_wallet({"balanceTon": "0", "extraCurrencies": ["#1: 5"]})
    assert not _is_alive_wallet({"balanceTon": "0"})
    assert not _is_alive_wallet({"balanceTon": "abc"})


def test_telegram_notification_sends_for_history_only_wallet(monkeypatch):
    import app as app_module

    sent = {}

    class FakeResponse:
        ok = True

    def fake_post(url, json=None, timeout=None):
        sent.update(json or {})
        return FakeResponse()

    monkeypatch.setattr(app_module, "_load_settings", lambda: {
        "bot_token": "token",
        "user_id": "42",
        "notify_enabled": True,
        "tg_send_seed": False,
        "tg_send_addresses": False,
        "tg_send_balance": True,
    })
    monkeypatch.setattr(app_module.requests, "post", fake_post)

    status = app_module._send_telegram_notification(
        [{
            "version": "V5R1",
            "balanceTon": "0",
            "nonBounceable": "UQa",
            "bounceable": "EQa",
            "hasHistory": True,
        }],
        "mainnet",
    )

    assert status == "сообщение отправлено"
    assert "история: есть" in sent["text"]


def test_parse_words_modes():
    from app import _parse_words

    assert _parse_words("24") == ["24"]
    assert _parse_words("12") == ["12"]
    assert _parse_words("12,24") == ["12", "24"]
    assert _parse_words("24,12") == ["12", "24"]
    assert _parse_words(" 12 , 24 ") == ["12", "24"]
    assert _parse_words("15") is None
    assert _parse_words("") is None


def test_settings_rejects_bad_word_mode():
    client, headers = csrf_client()
    response = client.post(
        "/api/settings",
        json={"notify_enabled": False, "scan_words": "15"},
        headers=headers,
    )
    assert response.status_code == 400


def test_settings_accepts_mixed_word_mode():
    client, headers = csrf_client()
    settings_path = Path(__file__).resolve().parents[1] / "settings.json"
    backup = settings_path.read_bytes() if settings_path.exists() else None
    try:
        response = client.post(
            "/api/settings",
            json={"notify_enabled": False, "scan_words": "12,24"},
            headers=headers,
        )
        assert response.status_code == 200
        assert response.get_json()["scan_words"] == "12,24"
        reloaded = client.get("/api/settings").get_json()
        assert reloaded["scan_words"] == "12,24"
    finally:
        if backup is None:
            settings_path.unlink(missing_ok=True)
        else:
            settings_path.write_bytes(backup)


def test_all_api_keys_reads_pool_and_legacy():
    from app import _all_api_keys

    assert _all_api_keys({"api_keys": ["a", "b", "a"]}) == ["a", "b"]
    assert _all_api_keys({"api_keys": [], "api_key": "x"}) == ["x"]
    assert _all_api_keys({"api_keys": "a\nb", "api_key": ""}) == ["a", "b"]
    assert _all_api_keys({"api_keys": [], "api_key": ""}) == []


def test_settings_saves_multiple_keys_without_leaking():
    client, headers = csrf_client()
    settings_path = Path(__file__).resolve().parents[1] / "settings.json"
    backup = settings_path.read_bytes() if settings_path.exists() else None
    try:
        response = client.post(
            "/api/settings",
            json={
                "notify_enabled": False,
                "api_keys": "mainnet-key-one-1234567890\nmainnet-key-two-1234567890",
            },
            headers=headers,
        )
        assert response.status_code == 200
        body = response.get_json()
        assert body["api_keys_count"] == 2
        assert body["has_api_key"] is True
        text = response.get_data(as_text=True)
        assert "mainnet-key-one-1234567890" not in text
        assert "mainnet-key-two-1234567890" not in text

        reloaded = client.get("/api/settings").get_json()
        assert reloaded["api_keys_count"] == 2
    finally:
        if backup is None:
            settings_path.unlink(missing_ok=True)
        else:
            settings_path.write_bytes(backup)
