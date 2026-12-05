from __future__ import annotations

import subprocess

from app import create_app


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
