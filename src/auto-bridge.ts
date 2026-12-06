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
  const apiKey = process.argv[3] || "";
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

  const baseRps = clamp(
    parseFloat(process.argv[6] || "0") || (apiKey ? 9 : 1),
    0.5,
    50,
  );
  let requestsPerSec = baseRps;
  const concurrency = clamp(
    parseInt(process.argv[7] || "0", 10) ||
      Math.max(2, Math.min(24, Math.ceil(baseRps * 0.8))),
    1,
    64,
  );

  let checked = 0;
  let found = 0;
  let authErrors = 0;
  let pending = 0;
  let lastRateLimitAt = 0;
  let pauseUntil = 0;
  let nextRequestAt = 0;
  const startTime = Date.now();
  const state = loadState();

  output({
    type: "started",
    network,
    intervalMs: Math.round(1000 / requestsPerSec),
    apiKey: !!apiKey,
    maxChecks: maxChecks === Infinity ? 0 : maxChecks,
    nonce: state.nonce,
    requestsPerSec,
    concurrency,
    words: allowedWordCounts,
  });

  const progressTimer = setInterval(() => {
    if (requestsPerSec < baseRps && Date.now() - lastRateLimitAt > 30_000) {
      requestsPerSec = Math.min(baseRps, requestsPerSec + 0.5);
    }
    const elapsed = (Date.now() - startTime) / 1000;
    output({
      type: "progress",
      checked,
      total: state.nonce,
      found,
      rate: elapsed > 0 ? (checked / elapsed) * 60 : 0,
      elapsed: Math.round(elapsed),
      intervalMs: checked > 0 ? Math.round((elapsed * 1000) / checked) : 0,
      authErrors,
    });
  }, 3000);

  async function acquireSlot(): Promise<void> {
    const pauseLeft = pauseUntil - Date.now();
    if (pauseLeft > 0) await delay(pauseLeft);
    const now = Date.now();
    nextRequestAt = Math.max(nextRequestAt, now);
    const slot = nextRequestAt;
    nextRequestAt += 1000 / requestsPerSec;
    const wait = slot - now;
    if (wait > 0) await delay(wait);
  }

  function noteRateLimit(): void {
    lastRateLimitAt = Date.now();
    requestsPerSec = Math.max(0.5, requestsPerSec / 2);
    pauseUntil = Date.now() + 2000;
    output({ type: "rate_limited", backoffMs: 2000, requestsPerSec });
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
            await acquireSlot();
            return checkWallet(wallet, network, apiKey || undefined);
          }),
        );

        let sawRateLimit = false;
        mapped = results.map((result) => {
          if (result.error) {
            if (isAuthError(result.error)) {
              authErrors++;
            } else if (isRateLimitError(result.error)) {
              sawRateLimit = true;
            }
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
          return {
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
          };
        });
        if (sawRateLimit) noteRateLimit();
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
