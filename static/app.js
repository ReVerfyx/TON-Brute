const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";

const settingsModal = document.querySelector("#settingsModal");
const openSettings = document.querySelector("#openSettings");
const closeSettings = document.querySelector("#closeSettings");
const settingsForm = document.querySelector("#settingsForm");
const botToken = document.querySelector("#botToken");
const userId = document.querySelector("#userId");
const notifyEnabled = document.querySelector("#notifyEnabled");
const saveSettings = document.querySelector("#saveSettings");
const settingsStatus = document.querySelector("#settingsStatus");
const serverHost = document.querySelector("#serverHost");
const serverPort = document.querySelector("#serverPort");
const findPort = document.querySelector("#findPort");
const checkPort = document.querySelector("#checkPort");
const portStatus = document.querySelector("#portStatus");
const serverAddress = document.querySelector("#serverAddress");

openSettings.addEventListener("click", () => {
  settingsModal.hidden = false;
  document.body.style.overflow = "hidden";
  loadSettings();
});

function closeSettingsModal() {
  settingsModal.hidden = true;
  document.body.style.overflow = "";
  settingsStatus.hidden = true;
}

closeSettings.addEventListener("click", closeSettingsModal);
settingsModal.addEventListener("click", (e) => {
  if (e.target.classList.contains("modal-backdrop")) closeSettingsModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsModal.hidden) closeSettingsModal();
});

settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  settingsStatus.hidden = true;
  saveSettings.disabled = true;
  saveSettings.querySelector(".button-label").textContent = "Сохранение…";
  try {
    const body = {
      notify_enabled: notifyEnabled.checked,
      server_host: serverHost.value.trim(),
      server_port: serverPort.value.trim(),
    };
    const bv = botToken.value.trim();
    const uv = userId.value.trim();
    if (bv) body.bot_token = bv;
    if (uv) body.user_id = uv;
    const resp = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify(body),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "Ошибка");
    botToken.value = "";
    botToken.placeholder = data.has_token ? data.bot_token : "Токен не задан";
    userId.value = data.user_id || "";
    showSettingsSuccess("Сохранено. Перезапустите приложение, чтобы применить IP и порт.");
    loadServerInfo();
  } catch (err) {
    showSettingsError(err instanceof Error ? err.message : "Ошибка");
  } finally {
    saveSettings.disabled = false;
    saveSettings.querySelector(".button-label").textContent = "Сохранить настройки";
  }
});

function showSettingsError(msg) {
  settingsStatus.textContent = msg;
  settingsStatus.className = "alert";
  settingsStatus.hidden = false;
}

function showSettingsSuccess(msg) {
  settingsStatus.textContent = msg;
  settingsStatus.className = "alert alert-success";
  settingsStatus.hidden = false;
}

async function loadSettings() {
  try {
    const resp = await fetch("/api/settings", {
      headers: { "X-CSRF-Token": csrfToken },
    });
    if (!resp.ok) return;
    const data = await resp.json();
    botToken.placeholder = data.has_token ? data.bot_token : "Токен не задан";
    userId.value = data.user_id || "";
    notifyEnabled.checked = data.notify_enabled;
    serverHost.value = data.server_host || "";
    serverPort.value = data.server_port || "";
  } catch {
    /* ignore */
  }
  loadServerInfo();
}

async function loadServerInfo() {
  try {
    const resp = await fetch("/api/server");
    if (!resp.ok) return;
    const data = await resp.json();
    const lines = [`Слушает: ${data.host}:${data.port}`];
    if (data.addresses && data.addresses.length) {
      lines.push(`С телефона: ${data.addresses.map((a) => `http://${a}:${data.port}`).join("  ·  ")}`);
    }
    if (data.port_free === false) {
      lines.push("Порт сейчас занят — выберите другой.");
    }
    serverAddress.textContent = lines.join("\n");
    serverAddress.hidden = false;
  } catch {
    /* ignore */
  }
}

findPort.addEventListener("click", async () => {
  portStatus.textContent = "Ищем свободный порт…";
  try {
    const resp = await fetch("/api/server/free_port?start=10000&end=65535");
    const data = await resp.json();
    if (!resp.ok || !data.port) throw new Error(data.error || "Свободный порт не найден");
    serverPort.value = data.port;
    portStatus.textContent = `Свободный порт: ${data.port}. Не забудьте сохранить и перезапустить.`;
  } catch (err) {
    portStatus.textContent = err instanceof Error ? err.message : "Ошибка";
  }
});

checkPort.addEventListener("click", async () => {
  const value = serverPort.value.trim();
  if (!value) {
    portStatus.textContent = "Сначала укажите порт.";
    return;
  }
  portStatus.textContent = "Проверяем порт…";
  try {
    const resp = await fetch(`/api/server/check_port?port=${encodeURIComponent(value)}`);
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "Ошибка");
    portStatus.textContent = data.free
      ? `Порт ${data.port} свободен.`
      : `Порт ${data.port} занят — выберите другой.`;
  } catch (err) {
    portStatus.textContent = err instanceof Error ? err.message : "Ошибка";
  }
});

function textElement(tag, className, value) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}

function addressBlock(label, address, secondary = false) {
  const block = document.createElement("div");
  if (secondary) block.className = "secondary-address";
  block.append(textElement("div", "address-label", label));
  const row = document.createElement("div");
  row.className = "address-row";
  row.append(textElement("code", "address", address));
  const copy = textElement("button", "copy-button", "Копировать");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(address);
      copy.textContent = "Готово";
      window.setTimeout(() => { copy.textContent = "Копировать"; }, 1200);
    } catch {
      copy.textContent = "Ошибка";
      window.setTimeout(() => { copy.textContent = "Копировать"; }, 1200);
    }
  });
  row.append(copy);
  block.append(row);
  return block;
}

const autoStart = document.querySelector("#autoStart");
const autoPause = document.querySelector("#autoPause");
const autoResume = document.querySelector("#autoResume");
const autoStop = document.querySelector("#autoStop");
const autoChecked = document.querySelector("#autoChecked");
const autoFound = document.querySelector("#autoFound");
const autoRate = document.querySelector("#autoRate");
const autoInterval = document.querySelector("#autoInterval");
const autoElapsed = document.querySelector("#autoElapsed");
const autoStatus = document.querySelector("#autoStatus");
const autoFoundList = document.querySelector("#autoFoundList");
const autoCurrentSeed = document.querySelector("#autoCurrentSeed");
const autoCurrentSeedText = document.querySelector("#autoCurrentSeedText");

const MAX_FOUND_DOM = 50;

function formatElapsed(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}ч ${m}м`;
  if (m > 0) return `${m}м ${s}с`;
  return `${s}с`;
}

let autoEventSource = null;
let autoRunning = false;
let autoReconnectAttempts = 0;
const MAX_RECONNECT = 5;

function autoShowStatus(msg, isError = false) {
  autoStatus.textContent = msg;
  autoStatus.className = "alert" + (isError ? "" : " alert-success");
  autoStatus.hidden = false;
}

function autoHideStatus() {
  autoStatus.hidden = true;
}

function autoAddFound(data) {
  autoFoundList.hidden = false;

  const block = document.createElement("div");
  block.className = "auto-found-block";

  const seedRow = document.createElement("div");
  seedRow.className = "auto-seed-row";
  const seedCode = document.createElement("code");
  seedCode.className = "auto-seed";
  seedCode.textContent = data.mnemonic || "—";
  const copySeed = document.createElement("button");
  copySeed.type = "button";
  copySeed.className = "copy-button";
  copySeed.textContent = "Копировать";
  copySeed.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(data.mnemonic || "");
      copySeed.textContent = "Готово";
      window.setTimeout(() => { copySeed.textContent = "Копировать"; }, 1200);
    } catch {
      copySeed.textContent = "Ошибка";
      window.setTimeout(() => { copySeed.textContent = "Копировать"; }, 1200);
    }
  });
  seedRow.append(seedCode, copySeed);

  const grid = document.createElement("div");
  grid.className = "wallet-grid auto-found-grid";
  data.wallets.forEach((w) => {
    const card = document.createElement("article");
    card.className = "wallet-card";
    const top = document.createElement("div");
    top.className = "wallet-top";
    top.append(textElement("span", "version", w.version));
    top.append(textElement("span", "state", w.state || "проверен"));
    card.append(top);
    const bal = textElement("div", "balance", w.balanceTon || "0");
    bal.append(textElement("span", "", " TON"));
    card.append(bal);
    card.append(addressBlock("Non-bounceable · UQ", w.nonBounceable));
    card.append(addressBlock("Bounceable · EQ", w.bounceable, true));
    grid.appendChild(card);
  });

  block.append(seedRow, grid);
  autoFoundList.insertBefore(block, autoFoundList.querySelector(".auto-found-block"));

  const blocks = autoFoundList.querySelectorAll(".auto-found-block");
  if (blocks.length > MAX_FOUND_DOM) {
    blocks[blocks.length - 1].remove();
  }
}

function connectSSE() {
  autoEventSource = new EventSource(`/api/auto/start?network=mainnet&max_checks=0`);

  autoEventSource.onmessage = (event) => {
    autoReconnectAttempts = 0;
    try {
      const data = JSON.parse(event.data);
      if (data.type === "progress" || data.type === "result") {
        autoRestartsLeft = MAX_AUTO_RESTARTS;
      }
      if (data.type === "started") {
        autoCurrentSeedText.textContent = "Готов...";
      } else if (data.type === "result") {
        autoCurrentSeedText.textContent = data.mnemonic || "";
        if (data.hasBalance) {
          autoAddFound(data);
        }
      } else if (data.type === "progress") {
        autoChecked.textContent = data.checked;
        autoFound.textContent = data.found;
        autoRate.textContent = typeof data.rate === "number" ? data.rate.toFixed(1) : data.rate;
        if (data.intervalMs) autoInterval.textContent = data.intervalMs;
        if (typeof data.elapsed === "number") autoElapsed.textContent = formatElapsed(data.elapsed);
        if (data.authErrors > 0) {
          autoShowStatus(`Ошибки API: ${data.authErrors} — неверный или отсутствующий API-ключ`, true);
        }
      } else if (data.type === "paused") {
        autoPause.hidden = true;
        autoResume.hidden = false;
        autoShowStatus("Пауза.", true);
      } else if (data.type === "rate_limited") {
        autoShowStatus(`Лимит запросов: ожидание ${data.backoffMs} мс...`, true);
      } else if (data.type === "stopped") {
        autoChecked.textContent = data.checked;
        autoFound.textContent = data.found;
        autoRunning = false;
        autoStart.hidden = false;
        autoPause.hidden = true;
        autoResume.hidden = true;
        autoStop.hidden = true;
        if (data.reason === "range_exhausted") {
          autoCurrentSeedText.textContent = "Диапазон исчерпан";
          autoShowStatus(`Диапазон исчерпан. Проверено ${data.checked}, найдено ${data.found}.`);
        } else {
          autoCurrentSeedText.textContent = "Остановлено";
          autoShowStatus(`Сканер остановлен. Проверено ${data.checked}, найдено ${data.found}.`);
        }
      } else if (data.type === "reconnecting") {
        autoCurrentSeedText.textContent = `Переподключение (${data.attempt}/${data.max})...`;
      } else if (data.type === "fatal" || data.type === "error") {
        autoCurrentSeedText.textContent = "Ошибка";
        autoPause.hidden = true;
        autoResume.hidden = true;
        autoShowStatus(data.error || "Произошла ошибка.", true);
        autoRunning = false;
        autoRestartAfterDelay();
      }
    } catch {
      /* ignore */
    }
  };

  autoEventSource.onerror = () => {
    if (autoEventSource) {
      autoEventSource.onmessage = null;
      autoEventSource.onerror = null;
      autoEventSource.close();
      autoEventSource = null;
    }
    if (autoRunning && autoReconnectAttempts < MAX_RECONNECT) {
      autoReconnectAttempts++;
      const backoff = Math.min(1000 * Math.pow(2, autoReconnectAttempts), 15000);
      autoCurrentSeedText.textContent = `Переподключение (${autoReconnectAttempts}/${MAX_RECONNECT})...`;
      setTimeout(connectSSE, backoff);
    } else if (autoRunning) {
      autoRunning = false;
      autoShowStatus("Соединение потеряно. Переподключение...", true);
      autoRestartAfterDelay();
    }
  };
}

function startAutoScan() {
  if (autoRunning) return;
  autoHideStatus();
  autoReconnectAttempts = 0;
  autoRunning = true;
  autoStart.hidden = true;
  autoPause.hidden = false;
  autoResume.hidden = true;
  autoStop.hidden = false;
  connectSSE();
}

function stopAutoScan() {
  if (autoEventSource) {
    autoEventSource.onmessage = null;
    autoEventSource.onerror = null;
    autoEventSource.close();
    autoEventSource = null;
  }
  if (autoRestartTimer) {
    clearTimeout(autoRestartTimer);
    autoRestartTimer = null;
  }
  autoRestartsLeft = MAX_AUTO_RESTARTS;
  fetch("/api/auto/stop", { method: "POST" }).catch(() => {});
  autoRunning = false;
  autoStart.hidden = false;
  autoPause.hidden = true;
  autoResume.hidden = true;
  autoStop.hidden = true;
  autoCurrentSeedText.textContent = "Остановлено";
}

autoPause.addEventListener("click", () => {
  fetch("/api/auto/pause", { method: "POST" }).catch(() => {});
});

autoResume.addEventListener("click", () => {
  fetch("/api/auto/resume", { method: "POST" }).catch(() => {});
  autoPause.hidden = false;
  autoResume.hidden = true;
  autoHideStatus();
});

autoStop.addEventListener("click", stopAutoScan);
autoStart.addEventListener("click", startAutoScan);

let autoRestartTimer = null;
const AUTO_RESTART_DELAY = 5000;
const MAX_AUTO_RESTARTS = 10;
let autoRestartsLeft = MAX_AUTO_RESTARTS;

function autoRestartAfterDelay() {
  if (autoRestartTimer) return;
  if (autoRestartsLeft <= 0) return;
  autoRestartsLeft--;
  autoRestartTimer = window.setTimeout(() => {
    autoRestartTimer = null;
    if (!autoRunning) {
      autoShowStatus(`Автоматический перезапуск... (${MAX_AUTO_RESTARTS - autoRestartsLeft}/${MAX_AUTO_RESTARTS})`, true);
      startAutoScan();
    }
  }, AUTO_RESTART_DELAY);
}

async function boot() {
  try {
    const resp = await fetch("/health", { method: "GET" });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data.auto_bridge) return;
  } catch {
    return;
  }
  startAutoScan();
  setInterval(() => {
    fetch("/health", { method: "GET" }).catch(() => {});
  }, 25 * 60 * 1000);
}

boot();
