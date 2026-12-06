(() => {
  "use strict";

  const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
  const $ = (id) => document.getElementById(id);

  const el = {
    netChip: $("netChip"),
    apiChip: $("apiChip"),
    autoStart: $("autoStart"),
    autoPause: $("autoPause"),
    autoResume: $("autoResume"),
    autoStop: $("autoStop"),
    autoState: $("autoState"),
    autoStateText: $("autoStateText"),
    autoChecked: $("autoChecked"),
    autoFound: $("autoFound"),
    avgRate: $("avgRate"),
    autoElapsed: $("autoElapsed"),
    totalNonce: $("totalNonce"),
    authErrors: $("authErrors"),
    autoInterval: $("autoInterval"),
    autoStatus: $("autoStatus"),
    autoFoundList: $("autoFoundList"),
    foundEmpty: $("foundEmpty"),
    foundCount: $("foundCount"),
    autoCurrentSeedText: $("autoCurrentSeedText"),
    copySeed: $("copySeed"),
    liveMode: $("liveMode"),
    speedValue: $("speedValue"),
    speedBadge: $("speedBadge"),
    speedPerMin: $("speedPerMin"),
    speedChart: $("speedChart"),
    chartHint: $("chartHint"),
    runNetwork: $("runNetwork"),
    runVersions: $("runVersions"),
    runLimit: $("runLimit"),
    settingsForm: $("settingsForm"),
    botToken: $("botToken"),
    userId: $("userId"),
    notifyEnabled: $("notifyEnabled"),
    tgSendSeed: $("tgSendSeed"),
    tgSendAddresses: $("tgSendAddresses"),
    tgSendBalance: $("tgSendBalance"),
    testTelegram: $("testTelegram"),
    tgStatus: $("tgStatus"),
    verV3R2: $("verV3R2"),
    verV4R2: $("verV4R2"),
    verV5R1: $("verV5R1"),
    scanNetwork: $("scanNetwork"),
    scanMaxChecks: $("scanMaxChecks"),
    scanRps: $("scanRps"),
    scanWords: $("scanWords"),
    apiKeys: $("apiKeys"),
    serverHost: $("serverHost"),
    serverPort: $("serverPort"),
    findPort: $("findPort"),
    checkPort: $("checkPort"),
    portStatus: $("portStatus"),
    serverAddress: $("serverAddress"),
    saveSettings: $("saveSettings"),
    settingsStatus: $("settingsStatus"),
  };

  const state = {
    running: false,
    paused: false,
    network: "mainnet",
    maxChecks: "0",
    versions: ["V3R2", "V4R2", "V5R1"],
    es: null,
    reconnect: 0,
    retryPending: false,
    lastChecked: 0,
    lastTs: 0,
    smoothed: 0,
    history: [],
    maxHistory: 60,
    seed: "",
    foundLocal: 0,
    tab: "scan",
  };

  const fmt = (n) => Number(n || 0).toLocaleString("ru-RU");

  function formatDuration(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h) return `${h}ч ${m}м`;
    if (m) return `${m}м ${sec}с`;
    return `${sec}с`;
  }

  /* ---------------- tabs ---------------- */
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".tab").forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("is-active", panel.id === "panel-" + tab);
    });
    if (tab === "scan") {
      requestAnimationFrame(drawChart);
    }
  }

  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => switchTab(button.dataset.tab));
  });

  /* ---------------- status + controls ---------------- */
  function showStatus(msg, kind) {
    el.autoStatus.textContent = msg;
    el.autoStatus.className = "alert" + (kind === "ok" ? " alert-success" : "");
    el.autoStatus.hidden = false;
  }
  function hideStatus() {
    el.autoStatus.hidden = true;
  }

  const STATE_LABEL = { running: "Работает", paused: "Пауза", idle: "Ожидание", stopped: "Остановлено", error: "Ошибка" };
  const STATE_CLASS = { running: "state-run", paused: "state-pause", idle: "state-idle", stopped: "state-idle", error: "state-err" };
  const LIVE_LABEL = { running: "идёт сканирование", paused: "приостановлено", idle: "готова к запуску", stopped: "остановлено", error: "ошибка" };

  function setControls(mode) {
    const active = mode === "running" || mode === "paused";
    el.autoStart.hidden = active;
    el.autoPause.hidden = mode !== "running";
    el.autoResume.hidden = mode !== "paused";
    el.autoStop.hidden = !active;
    el.autoState.className = "state-pill " + (STATE_CLASS[mode] || "state-idle");
    el.autoStateText.textContent = STATE_LABEL[mode] || "Ожидание";
    el.liveMode.textContent = LIVE_LABEL[mode] || "";
  }

  /* ---------------- speed + chart ---------------- */
  function drawChart() {
    const canvas = el.speedChart;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 320;
    const h = canvas.clientHeight || 96;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = (h * i) / 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const data = state.history;
    if (data.length < 2) {
      ctx.strokeStyle = "rgba(111,242,201,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, h - 10);
      ctx.lineTo(w, h - 10);
      ctx.stroke();
      return;
    }

    const max = Math.max(1, ...data);
    const pad = 10;
    const stepX = w / (data.length - 1);
    const yFor = (v) => h - pad - (v / max) * (h - pad * 2);
    const pts = data.map((v, i) => ({ x: i * stepX, y: yFor(v) }));

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(111,242,201,0.34)");
    grad.addColorStop(1, "rgba(111,242,201,0)");
    ctx.beginPath();
    ctx.moveTo(0, h);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = "#6ff2c9";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.stroke();

    const last = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(last.x, last.y, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = "#6ff2c9";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(last.x, last.y, 7, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(111,242,201,0.3)";
    ctx.stroke();
  }

  function setSpeed(perMin) {
    const safe = Math.max(0, perMin || 0);
    const perSec = safe / 60;
    el.speedValue.textContent = perSec.toFixed(2);
    el.speedBadge.textContent = perSec.toFixed(2) + "/с";
    el.speedPerMin.textContent = fmt(Math.round(safe));
    state.history.push(safe);
    if (state.history.length > state.maxHistory) state.history.shift();
    el.chartHint.textContent =
      state.history.length > 1 ? "последние " + state.history.length + " замеров" : "График заполняется после запуска";
    drawChart();
  }

  /* ---------------- found wallets ---------------- */
  async function copyText(text, button) {
    const original = button.textContent;
    try {
      await navigator.clipboard.writeText(text || "");
      button.textContent = "Готово";
    } catch {
      button.textContent = "Ошибка";
    }
    setTimeout(() => {
      button.textContent = original;
    }, 1200);
  }

  function addressLine(label, address) {
    const wrap = document.createElement("div");
    wrap.className = "address-line";
    const title = document.createElement("span");
    title.className = "address-label";
    title.textContent = label;
    const row = document.createElement("div");
    row.className = "address-row";
    const code = document.createElement("code");
    code.className = "address";
    code.textContent = address || "—";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn copy-mini";
    btn.textContent = "Копировать";
    btn.addEventListener("click", () => copyText(address, btn));
    row.append(code, btn);
    wrap.append(title, row);
    return wrap;
  }

  function walletCard(wallet) {
    const card = document.createElement("div");
    card.className = "wallet-card";
    const top = document.createElement("div");
    top.className = "wallet-top";
    const version = document.createElement("span");
    version.className = "version";
    version.textContent = wallet.version || "wallet";
    const status = document.createElement("span");
    status.className = "wallet-state";
    status.textContent = wallet.state || "проверен";
    top.append(version, status);
    card.append(top);

    const balance = document.createElement("div");
    balance.className = "balance";
    balance.textContent = wallet.balanceTon || "0";
    const unit = document.createElement("span");
    unit.textContent = " TON";
    balance.append(unit);
    card.append(balance);
    card.append(addressLine("Non-bounceable · UQ", wallet.nonBounceable));
    card.append(addressLine("Bounceable · EQ", wallet.bounceable));

    const extras = [];
    if (wallet.hasHistory) extras.push("история есть");
    if (wallet.eventCount) extras.push("событий: " + fmt(wallet.eventCount));
    if (wallet.nftCount) {
      const names = (wallet.nftNames || []).join(", ");
      extras.push("NFT: " + fmt(wallet.nftCount) + (names ? " (" + names + ")" : ""));
    }
    if (wallet.jettonCount) {
      const symbols = (wallet.jettonSymbols || []).join(", ");
      extras.push("жетоны: " + fmt(wallet.jettonCount) + (symbols ? " (" + symbols + ")" : ""));
    }
    if (wallet.extraCurrencies && wallet.extraCurrencies.length) {
      extras.push("доп. валюты: " + wallet.extraCurrencies.length);
    }
    if (wallet.lastActivity) {
      extras.push("активность: " + new Date(wallet.lastActivity * 1000).toLocaleString("ru-RU"));
    }
    if (extras.length) {
      const assets = document.createElement("div");
      assets.className = "wallet-assets";
      assets.textContent = extras.join(" · ");
      card.append(assets);
    }
    return card;
  }

  function addFound(data) {
    el.foundEmpty.hidden = true;
    const block = document.createElement("article");
    block.className = "found-block";

    const seedRow = document.createElement("div");
    seedRow.className = "found-seed-row";
    const seedCode = document.createElement("code");
    seedCode.className = "found-seed";
    seedCode.textContent = data.mnemonic || "";
    const seedBtn = document.createElement("button");
    seedBtn.type = "button";
    seedBtn.className = "copy-btn";
    seedBtn.textContent = "Копировать";
    seedBtn.addEventListener("click", () => copyText(data.mnemonic, seedBtn));
    seedRow.append(seedCode, seedBtn);
    block.append(seedRow);

    const grid = document.createElement("div");
    grid.className = "wallet-grid";
    (data.wallets || []).forEach((w) => grid.append(walletCard(w)));
    block.append(grid);

    el.autoFoundList.insertBefore(block, el.autoFoundList.firstChild);
    const blocks = el.autoFoundList.querySelectorAll(".found-block");
    if (blocks.length > 50) blocks[blocks.length - 1].remove();

    state.foundLocal += 1;
    el.foundCount.textContent = fmt(state.foundLocal);
    el.autoFound.textContent = fmt(state.foundLocal);
  }

  function clearFound() {
    el.autoFoundList.querySelectorAll(".found-block").forEach((b) => b.remove());
    el.foundEmpty.hidden = false;
    el.foundCount.textContent = "0";
    state.foundLocal = 0;
  }

  /* ---------------- scan control ---------------- */
  function closeStream() {
    if (state.es) {
      state.es.onmessage = null;
      state.es.onerror = null;
      state.es.close();
      state.es = null;
    }
  }

  function connect(attachOnly) {
    closeStream();
    let url =
      "/api/auto/start?network=" +
      encodeURIComponent(state.network) +
      "&max_checks=" +
      encodeURIComponent(state.maxChecks) +
      "&versions=" +
      encodeURIComponent(state.versions.join(","));
    if (attachOnly) url += "&attach=1";
    const es = new EventSource(url);
    state.es = es;
    es.onmessage = onEvent;
    es.onerror = onStreamError;
  }

  function onEvent(event) {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    state.reconnect = 0;

    switch (data.type) {
      case "attached":
        state.running = true;
        if (data.network === "mainnet" || data.network === "testnet") {
          state.network = data.network;
          el.runNetwork.textContent = data.network;
        }
        if (Array.isArray(data.versions) && data.versions.length) {
          state.versions = data.versions.slice();
          el.runVersions.textContent = data.versions.join(" · ");
        }
        if (typeof data.paused === "boolean") {
          state.paused = data.paused;
          setControls(data.paused ? "paused" : "running");
        }
        break;
      case "started":
        el.autoCurrentSeedText.textContent = "Готов...";
        if (data.intervalMs) el.autoInterval.textContent = data.intervalMs;
        if (typeof data.apiKey === "boolean") {
          const n = data.apiKeys || 1;
          el.apiChip.textContent = data.apiKey
            ? "API: " + (n > 1 ? n + " ключей" : "ключ")
            : "API: без ключа";
        }
        break;
      case "result":
        state.seed = data.mnemonic || "";
        el.autoCurrentSeedText.textContent = state.seed || "—";
        if (data.hasBalance || data.hasAssets) addFound(data);
        break;
      case "progress":
        onProgress(data);
        break;
      case "rate_limited":
        showStatus("Лимит запросов: пауза " + (data.backoffMs || "?") + " мс");
        break;
      case "key_disabled":
        showStatus("Один API-ключ отключён, осталось: " + (data.apiKeys ?? 0));
        break;
      case "stopped": {
        state.running = false;
        state.paused = false;
        closeStream();
        setControls("stopped");
        el.autoCurrentSeedText.textContent = "Остановлено";
        const reason = data.reason === "range_exhausted" ? "Диапазон исчерпан" : "Сканер остановлен";
        showStatus(reason + ". Проверено " + fmt(data.checked) + ", найдено " + fmt(data.found) + ".", "ok");
        break;
      }
      case "reconnecting":
        showStatus("Переподключение (" + data.attempt + "/" + data.max + ")...");
        break;
      case "fatal":
        state.running = false;
        closeStream();
        setControls("error");
        showStatus(data.error || "Критическая ошибка");
        break;
      case "error":
        showStatus("Ошибка: " + (data.error || ""));
        break;
    }
  }

  function onProgress(d) {
    el.autoChecked.textContent = fmt(d.checked);
    el.autoFound.textContent = fmt(d.found);
    el.foundCount.textContent = fmt(d.found);
    el.totalNonce.textContent = fmt(d.total);
    el.authErrors.textContent = fmt(d.authErrors);
    if (typeof d.intervalMs === "number") el.autoInterval.textContent = d.intervalMs;
    if (typeof d.elapsed === "number") el.autoElapsed.textContent = formatDuration(d.elapsed);
    if (typeof d.rate === "number") el.avgRate.textContent = fmt(Math.round(d.rate));

    const now = performance.now();
    if (!state.paused && state.lastTs && d.checked >= state.lastChecked) {
      const dt = (now - state.lastTs) / 1000;
      if (dt > 0.2) {
        const instant = ((d.checked - state.lastChecked) / dt) * 60;
        state.smoothed = state.smoothed ? state.smoothed * 0.6 + instant * 0.4 : instant;
      }
    }
    state.lastTs = now;
    state.lastChecked = d.checked;

    if (state.paused) {
      state.smoothed = 0;
      setSpeed(0);
      return;
    }
    setSpeed(state.smoothed || d.rate || 0);
  }

  function onStreamError() {
    closeStream();
    if (!state.running) return;
    if (state.retryPending) return;
    state.reconnect += 1;
    state.retryPending = true;
    const backoff = Math.min(1000 * Math.pow(2, Math.min(state.reconnect, 4)), 15000);
    showStatus("Связь с сервером потеряна. Сканер продолжает работать, переподключение (" + state.reconnect + ")...");
    setTimeout(() => {
      state.retryPending = false;
      if (state.running && !state.es) connect(true);
    }, backoff);
  }

  function startScan() {
    if (state.running) return;
    if (!state.versions.length) {
      showStatus("Выберите хотя бы одну версию кошелька на вкладке «Настройки».");
      switchTab("settings");
      return;
    }
    state.running = true;
    state.paused = false;
    state.reconnect = 0;
    state.retryPending = false;
    state.lastChecked = 0;
    state.lastTs = 0;
    state.smoothed = 0;
    state.history = [];
    state.seed = "";
    clearFound();
    el.autoChecked.textContent = "0";
    el.autoFound.textContent = "0";
    el.avgRate.textContent = "0";
    el.autoElapsed.textContent = "—";
    el.authErrors.textContent = "0";
    el.autoCurrentSeedText.textContent = "Запуск...";
    setSpeed(0);
    setControls("running");
    hideStatus();
    connect(false);
  }

  async function stopScan() {
    state.running = false;
    state.paused = false;
    closeStream();
    setControls("stopped");
    el.autoCurrentSeedText.textContent = "Остановлено";
    try {
      await fetch("/api/auto/stop", { method: "POST" });
    } catch {
      /* ignore */
    }
  }

  async function pauseScan() {
    try {
      await fetch("/api/auto/pause", { method: "POST" });
    } catch {
      /* ignore */
    }
    state.paused = true;
    setControls("paused");
    setSpeed(0);
    showStatus("Сканер на паузе.", "ok");
  }

  async function resumeScan() {
    try {
      await fetch("/api/auto/resume", { method: "POST" });
    } catch {
      /* ignore */
    }
    state.paused = false;
    state.lastTs = 0;
    setControls("running");
    hideStatus();
  }

  el.autoStart.addEventListener("click", startScan);
  el.autoStop.addEventListener("click", stopScan);
  el.autoPause.addEventListener("click", pauseScan);
  el.autoResume.addEventListener("click", resumeScan);
  el.copySeed.addEventListener("click", () => copyText(state.seed, el.copySeed));

  /* ---------------- settings ---------------- */
  function showMessage(target, msg, ok) {
    target.textContent = msg;
    target.className = "alert" + (ok ? " alert-success" : "");
    target.hidden = false;
  }

  function selectedVersions() {
    const list = [];
    if (el.verV3R2.checked) list.push("V3R2");
    if (el.verV4R2.checked) list.push("V4R2");
    if (el.verV5R1.checked) list.push("V5R1");
    return list;
  }

  function applySettings(data) {
    el.botToken.placeholder = data.has_token ? data.bot_token : "Токен не задан";
    el.userId.value = data.user_id || "";
    el.notifyEnabled.checked = !!data.notify_enabled;
    el.tgSendSeed.checked = !!data.tg_send_seed;
    el.tgSendAddresses.checked = data.tg_send_addresses !== false;
    el.tgSendBalance.checked = data.tg_send_balance !== false;
    el.apiKeys.placeholder = data.api_keys_count
      ? "Сохранено ключей: " + data.api_keys_count + " — вставь новые, чтобы заменить"
      : "вставьте один или несколько ключей";
    el.scanNetwork.value = data.scan_network || "mainnet";
    el.scanMaxChecks.value = data.scan_max_checks || "0";
    el.scanRps.value = data.scan_rps && data.scan_rps !== "0" ? data.scan_rps : "";
    el.scanWords.value = data.scan_words || "24";
    el.serverHost.value = data.server_host || "";
    el.serverPort.value = data.server_port || "";
    el.serverHost.placeholder = data.active_host || "0.0.0.0";
    el.serverPort.placeholder = String(data.active_port || "23045");

    const versions = String(data.wallet_versions || "V3R2,V4R2,V5R1")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    el.verV3R2.checked = versions.includes("V3R2");
    el.verV4R2.checked = versions.includes("V4R2");
    el.verV5R1.checked = versions.includes("V5R1");

    state.network = data.scan_network || "mainnet";
    state.maxChecks = data.scan_max_checks || "0";
    state.versions = selectedVersions();
    refreshRunInfo();
    el.netChip.innerHTML = '<span class="chip-dot"></span>' + state.network;
    el.apiChip.textContent = data.has_api_key
      ? (data.api_keys_count > 1 ? "API: " + data.api_keys_count + " ключей" : "API: ключ")
      : "API: без ключа";
    loadServerInfo();
  }

  function refreshRunInfo() {
    el.runNetwork.textContent = state.network;
    el.runVersions.textContent = state.versions.length ? state.versions.join(" · ") : "не выбраны";
    const limit = Number(state.maxChecks || 0);
    el.runLimit.textContent = limit > 0 ? fmt(limit) : "∞";
  }

  async function loadSettings() {
    try {
      const resp = await fetch("/api/settings", { headers: { "X-CSRF-Token": csrfToken } });
      if (!resp.ok) return;
      applySettings(await resp.json());
    } catch {
      /* ignore */
    }
  }

  async function persistSettings() {
    const versions = selectedVersions();
    if (!versions.length) throw new Error("Выберите хотя бы одну версию кошелька.");

    const body = {
      notify_enabled: el.notifyEnabled.checked,
      scan_network: el.scanNetwork.value,
      scan_max_checks: el.scanMaxChecks.value.trim() || "0",
      scan_rps: el.scanRps.value.trim() || "0",
      scan_words: el.scanWords.value,
      wallet_versions: versions.join(","),
      tg_send_seed: el.tgSendSeed.checked,
      tg_send_addresses: el.tgSendAddresses.checked,
      tg_send_balance: el.tgSendBalance.checked,
      server_host: el.serverHost.value.trim(),
      server_port: el.serverPort.value.trim(),
    };
    const bv = el.botToken.value.trim();
    const uv = el.userId.value.trim();
    const ak = el.apiKeys.value.trim();
    if (bv) body.bot_token = bv;
    if (uv) body.user_id = uv;
    if (ak) body.api_keys = ak;

    const resp = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || "Не удалось сохранить");
    return data;
  }

  el.settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const btn = event.submitter || el.saveSettings;
    const original = btn.textContent;
    el.settingsStatus.hidden = true;
    el.tgStatus.hidden = true;
    btn.disabled = true;
    btn.textContent = "Сохранение…";
    try {
      const data = await persistSettings();
      el.botToken.value = "";
      el.apiKeys.value = "";
      applySettings(data);
      const target = state.tab === "telegram" ? el.tgStatus : el.settingsStatus;
      showMessage(target, "Сохранено. Новые сеть, версии и лимит применятся при следующем запуске; IP и порт — после перезапуска.", true);
    } catch (err) {
      const target = state.tab === "telegram" ? el.tgStatus : el.settingsStatus;
      showMessage(target, err instanceof Error ? err.message : "Ошибка", false);
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });

  el.testTelegram.addEventListener("click", async () => {
    el.testTelegram.disabled = true;
    const original = el.testTelegram.textContent;
    el.testTelegram.textContent = "Отправка…";
    el.tgStatus.hidden = true;
    try {
      await persistSettings();
      const resp = await fetch("/api/telegram/test", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || "Ошибка Telegram");
      showMessage(el.tgStatus, data.message || "Тестовое сообщение отправлено.", true);
    } catch (err) {
      showMessage(el.tgStatus, err instanceof Error ? err.message : "Ошибка", false);
    } finally {
      el.testTelegram.disabled = false;
      el.testTelegram.textContent = original;
    }
  });

  /* ---------------- server ---------------- */
  async function loadServerInfo() {
    try {
      const resp = await fetch("/api/server");
      if (!resp.ok) return;
      const data = await resp.json();
      const lines = ["Активно: " + data.host + ":" + data.port];
      if (data.addresses && data.addresses.length) {
        lines.push("С телефона: " + data.addresses.map((a) => "http://" + a + ":" + data.port).join("  ·  "));
      }
      el.serverAddress.textContent = lines.join("\n");
      el.serverAddress.hidden = false;
    } catch {
      /* ignore */
    }
  }

  el.findPort.addEventListener("click", async () => {
    el.portStatus.textContent = "Ищем свободный порт…";
    try {
      const resp = await fetch("/api/server/free_port?start=10000&end=65535");
      const data = await resp.json();
      if (!resp.ok || !data.port) throw new Error(data.error || "Свободный порт не найден");
      el.serverPort.value = data.port;
      el.portStatus.textContent = "Свободный порт: " + data.port + ". Сохраните и перезапустите.";
    } catch (err) {
      el.portStatus.textContent = err instanceof Error ? err.message : "Ошибка";
    }
  });

  el.checkPort.addEventListener("click", async () => {
    const value = el.serverPort.value.trim();
    if (!value) {
      el.portStatus.textContent = "Сначала укажите порт.";
      return;
    }
    el.portStatus.textContent = "Проверяем порт…";
    try {
      const resp = await fetch("/api/server/check_port?port=" + encodeURIComponent(value));
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка");
      if (data.note) {
        el.portStatus.textContent = data.note;
      } else {
        el.portStatus.textContent = data.free ? "Порт " + data.port + " свободен." : "Порт " + data.port + " занят — выберите другой.";
      }
    } catch (err) {
      el.portStatus.textContent = err instanceof Error ? err.message : "Ошибка";
    }
  });

  /* ---------------- boot ---------------- */
  window.addEventListener("resize", () => {
    if (state.tab === "scan") drawChart();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!state.running || state.retryPending) return;
    state.reconnect = 0;
    connect(true);
  });

  window.addEventListener("pageshow", (event) => {
    if (!event.persisted || !state.running) return;
    state.reconnect = 0;
    state.retryPending = false;
    connect(true);
  });

  async function boot() {
    setControls("idle");
    drawChart();
    await loadSettings();
    try {
      const [healthResp, statusResp] = await Promise.all([
        fetch("/health"),
        fetch("/api/auto/status"),
      ]);
      if (healthResp.ok) {
        const data = await healthResp.json();
        if (data.node_ok === false) {
          showStatus("Node.js не найден на сервере — сканер не запустится. Установи Node 22+ или задай TONFINDER_NODE.");
        } else if (!data.auto_bridge) {
          showStatus("Модуль сканера не собран (dist/auto-bridge.js). Выполните npm run build.");
        }
      }
      if (statusResp.ok) {
        const status = await statusResp.json();
        if (status.running) {
          state.running = true;
          state.paused = !!status.paused;
          state.reconnect = 0;
          state.retryPending = false;
          setControls(status.paused ? "paused" : "running");
          hideStatus();
          connect(true);
        }
      }
    } catch {
      /* ignore */
    }
  }

  boot();
})();
