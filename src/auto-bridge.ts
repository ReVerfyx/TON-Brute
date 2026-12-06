import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  generateMnemonic,
  deriveWallets,
  checkWallet,
  type Network,
} from "./recovery.js";

const STATE_FILE = join(process.cwd(), "state.json");
const FOUND_FILE = join(process.cwd(), "found_wallets.txt");
const MAX_QUEUE = 1_000;

let running = true;
let paused = false;

const rl = createInterface({ input: stdin });
rl.on("line", (line: string) => {
  try {
    const cmd = JSON.parse(line);
    if (cmd.command === "stop") running = false;
    if (cmd.command === "pause") paused = true;
    if (cmd.command === "resume") paused = false;
  } catch {
    /* ignore */
  }
});

const writeQueue: string[] = [];
let draining = false;

function output(data: unknown): void {
  const line = JSON.stringify(data) + "\n";
  if (writeQueue.length >= MAX_QUEUE) {
    writeQueue.shift();
  }
  writeQueue.push(line);
  if (!draining) flush();
}

function flush(): void {
  draining = true;
  const line = writeQueue.shift();
  if (!line) {
    draining = false;
    return;
  }
  const ok = stdout.write(line);
  if (!ok) {
    stdout.once("drain", flush);
  } else {
    setImmediate(flush);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface State {
  nonce: number;
}

function loadState(): State {
  try {
    if (existsSync(STATE_FILE)) {
      return JSON.parse(readFileSync(STATE_FILE, "utf-8")) as State;
    }
  } catch {
    /* ignore */
  }
  return { nonce: 0 };
}

function saveState(s: State): void {
  try {
    writeFileSync(STATE_FILE, JSON.stringify(s), "utf-8");
  } catch {
    /* ignore */
  }
}

function appendFound(line: string): void {
  try {
    appendFileSync(FOUND_FILE, line + "\n", "utf-8");
  } catch {
    /* ignore */
  }
}

function isAuthError(err: string | undefined): boolean {
  if (!err) return false;
  const e = err.toLowerCase();
  return e.includes("401") || e.includes("unauthorized") || e.includes("api_key");
}

function isRateLimitError(err: string | undefined): boolean {
  if (!err) return false;
  const e = err.toLowerCase();
  return e.includes("429") || e.includes("too many") || e.includes("rate limit");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function main(): Promise<void> {
  const network = (process.argv[2] as Network) || "mainnet";
  const maxChecks = parseInt(process.argv[4] || "0", 10) || Infinity;
  const allowedVersions = new Set(
    (process.argv[5] || "V3R2,V4R2,V5R1")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  );
  const allowedWordCounts = (process.argv[8] || "24")
    .split(",")
    .map((value) => parseInt(value.trim(), 10))
    .filter((value): value is 12 | 24 => value === 12 || value === 24);
  if (allowedWordCounts.length === 0) allowedWordCounts.push(24);

  const envKeys = (process.env.TONFINDER_API_KEYS || "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  const keys = Array.from(
    new Set([...envKeys, process.argv[3] || ""].filter(Boolean)),
  );
  const perKeyRps = clamp(
    parseFloat(process.argv[6] || "0") || (keys.length > 0 ? 9 : 1),
    0.5,
    50,
  );

  interface KeySlot {
    key: string;
    rps: number;
    nextAt: number;
    cooldownUntil: number;
    authFails: number;
    dead: boolean;
  }

  const slots: KeySlot[] = (keys.length > 0 ? keys : [""]).map((key) => ({
    key,
    rps: keys.length > 0 ? perKeyRps : 1,
    nextAt: 0,
    cooldownUntil: 0,
    authFails: 0,
    dead: false,
  }));

  const concurrency = clamp(
    parseInt(process.argv[7] || "0", 10) ||
      Math.max(2, Math.ceil(perKeyRps * 0.8) * slots.length),
    1,
    64,
  );

  let checked = 0;
  let found = 0;
  let authErrors = 0;
  let pending = 0;
  let rr = 0;
  let lastRecoveryAt = Date.now();
  const startTime = Date.now();
  const state = loadState();

  const aliveKeys = () => slots.filter((slot) => !slot.dead).length;

  output({
    type: "started",
    network,
    intervalMs: Math.round(1000 / perKeyRps),
    apiKey: keys.length > 0,
    apiKeys: slots.length,
    maxChecks: maxChecks === Infinity ? 0 : maxChecks,
    nonce: state.nonce,
    requestsPerSec: perKeyRps,
    totalRequestsPerSec: perKeyRps * slots.length,
    concurrency,
    words: allowedWordCounts,
  });

  const progressTimer = setInterval(() => {
    const now = Date.now();
    if (now - lastRecoveryAt > 30_000) {
      lastRecoveryAt = now;
      for (const slot of slots) {
        if (!slot.dead && slot.rps < perKeyRps) {
          slot.rps = Math.min(perKeyRps, slot.rps + 0.5);
        }
      }
    }
    const elapsed = (now - startTime) / 1000;
    output({
      type: "progress",
      checked,
      total: state.nonce,
      found,
      rate: elapsed > 0 ? (checked / elapsed) * 60 : 0,
      elapsed: Math.round(elapsed),
      intervalMs: checked > 0 ? Math.round((elapsed * 1000) / checked) : 0,
      authErrors,
      apiKeys: aliveKeys(),
    });
  }, 3000);

  async function acquireSlot(): Promise<KeySlot | null> {
    for (;;) {
      const alive = slots.filter((slot) => !slot.dead);
      if (alive.length === 0) return null;
      const now = Date.now();
      let best = alive[0];
      let bestAt = 0;
      for (let i = 0; i < alive.length; i++) {
        const slot = alive[(rr + i) % alive.length];
        const at = Math.max(now, slot.nextAt, slot.cooldownUntil);
        if (i === 0 || at < bestAt) {
          best = slot;
          bestAt = at;
        }
        if (at <= now) break;
      }
      const wait = Math.max(0, bestAt - now);
      if (wait <= 0) {
        best.nextAt = now + 1000 / best.rps;
        rr = (rr + 1) % slots.length;
        return best;
      }
      await delay(Math.min(wait, 250));
    }
  }

  function noteRateLimit(slot: KeySlot): void {
    slot.rps = Math.max(0.5, slot.rps / 2);
    slot.cooldownUntil = Date.now() + 2000;
    output({
      type: "rate_limited",
      backoffMs: 2000,
      requestsPerSec: slot.rps,
      apiKeys: aliveKeys(),
    });
  }

  function noteAuthError(slot: KeySlot): void {
    slot.authFails++;
    if (slot.authFails >= 3) {
      slot.dead = true;
      output({ type: "key_disabled", apiKeys: aliveKeys() });
    }
  }

  async function worker(): Promise<void> {
    while (running) {
      while (paused && running) await delay(250);
      if (!running) break;
      if (maxChecks !== Infinity && checked + pending >= maxChecks) break;

      pending++;
      let phrase = "";
      let hasBalance = false;
      let hasAssets = false;
      let mapped: Array<{
        version: string;
        nonBounceable: string;
        bounceable: string;
        balanceTon: string;
        state?: string;
        error?: string;
        hasHistory?: boolean;
        extraCurrencies?: string[];
        nftCount?: number;
        nftNames?: string[];
        jettonCount?: number;
        jettonSymbols?: string[];
        eventCount?: number;
        lastActivity?: number;
      }> = [];

      try {
        const wordCount = allowedWordCounts.length === 1
          ? allowedWordCounts[0]
          : allowedWordCounts[Math.floor(Math.random() * allowedWordCounts.length)];
        const words = await generateMnemonic(wordCount);
        phrase = words.join(" ");
        const derived = (await deriveWallets(words, network)).filter((wallet) =>
          allowedVersions.has(wallet.version),
        );
        if (derived.length === 0) {
          await delay(1000);
          continue;
        }

        const results = await Promise.all(
          derived.map(async (wallet) => {
            const slot = await acquireSlot();
            if (slot === null) return null;
            const result = await checkWallet(wallet, network, slot.key || undefined);
            return { result, slot };
          }),
        );

        mapped = [];
        let usable = 0;
        for (const entry of results) {
          if (entry === null) continue;
          usable++;
          const { result, slot } = entry;
          if (result.error) {
            if (isAuthError(result.error)) {
              authErrors++;
              noteAuthError(slot);
            } else if (isRateLimitError(result.error)) {
              noteRateLimit(slot);
            }
          } else {
            slot.authFails = 0;
          }
          try {
            if (parseFloat(result.balanceTon || "0") > 0) hasBalance = true;
          } catch {
            /* ignore */
          }
          if (
            result.hasHistory ||
            (result.nftCount ?? 0) > 0 ||
            (result.jettonCount ?? 0) > 0 ||
            (result.extraCurrencies?.length ?? 0) > 0
          ) {
            hasAssets = true;
          }
          mapped.push({
            version: result.version,
            nonBounceable: result.nonBounceable,
            bounceable: result.bounceable,
            balanceTon: result.balanceTon || "0",
            state: result.state,
            error: result.error,
            hasHistory: result.hasHistory,
            extraCurrencies: result.extraCurrencies,
            nftCount: result.nftCount,
            nftNames: result.nftNames,
            jettonCount: result.jettonCount,
            jettonSymbols: result.jettonSymbols,
            eventCount: result.eventCount,
            lastActivity: result.lastActivity,
          });
        }
        if (usable === 0) {
          output({ type: "fatal", error: "Все API-ключи недоступны." });
          running = false;
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Неизвестная ошибка";
        output({ type: "error", error: msg });
      } finally {
        pending--;
      }

      if (!running) break;
      checked++;
      state.nonce++;
      if (state.nonce % 20 === 0) saveState(state);

      if (phrase) {
        if (hasBalance || hasAssets) {
          found++;
          appendFound(
            `${new Date().toISOString()}|${phrase}|${JSON.stringify(mapped)}`,
          );
        }
        output({
          type: "result",
          mnemonic: phrase,
          wallets: mapped,
          hasBalance,
          hasAssets,
        });
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    clearInterval(progressTimer);
    saveState(state);
    rl.close();
  }

  output({
    type: "stopped",
    checked,
    found,
    reason: checked >= maxChecks ? "range_exhausted" : "stopped",
  });
}

main().catch((err: unknown) => {
  rl.close();
  const msg = err instanceof Error ? err.message : "Неизвестная ошибка";
  output({ type: "fatal", error: msg });
  process.exitCode = 1;
});
