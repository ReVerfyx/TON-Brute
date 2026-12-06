import { mnemonicNew, mnemonicToWalletKey, mnemonicValidate } from "@ton/crypto";
import {
  TonClient,
  WalletContractV3R2,
  WalletContractV4,
  WalletContractV5R1,
} from "@ton/ton";
import { fromNano, type Address } from "@ton/core";

export type Network = "mainnet" | "testnet";
export type WalletVersion = "V3R2" | "V4R2" | "V5R1";

export interface DerivedWallet {
  version: WalletVersion;
  address: Address;
  bounceable: string;
  nonBounceable: string;
}

export interface WalletCheck extends DerivedWallet {
  balanceTon?: string;
  state?: "active" | "uninitialized" | "frozen";
  error?: string;
  hasHistory?: boolean;
  extraCurrencies?: string[];
  nftCount?: number;
  nftNames?: string[];
  jettonCount?: number;
  jettonSymbols?: string[];
  eventCount?: number;
  lastActivity?: number;
}

const clientCache = new Map<string, TonClient>();

function getClient(network: Network, apiKey?: string): TonClient {
  const key = `${network}:${apiKey || ""}`;
  let client = clientCache.get(key);
  if (!client) {
    const endpoint = network === "mainnet"
      ? "https://toncenter.com/api/v2/jsonRPC"
      : "https://testnet.toncenter.com/api/v2/jsonRPC";
    client = new TonClient({ endpoint, timeout: 15_000, apiKey });
    clientCache.set(key, client);
  }
  return client;
}

export function normalizeMnemonic(input: string): string[] {
  return input.trim().toLowerCase().split(/\s+/u).filter(Boolean);
}

export async function validateOwnedMnemonic(words: string[]): Promise<void> {
  if (words.length !== 12 && words.length !== 24) {
    throw new Error("Recovery-фраза должна состоять из 12 или 24 слов.");
  }

  if (!(await mnemonicValidate(words))) {
    throw new Error("Recovery-фраза не прошла проверку TON-мнемоники.");
  }
}

function formatAddress(address: Address, network: Network, bounceable: boolean): string {
  return address.toString({
    bounceable,
    testOnly: network === "testnet",
    urlSafe: true,
  });
}

export async function deriveWallets(
  words: string[],
  network: Network,
): Promise<DerivedWallet[]> {
  await validateOwnedMnemonic(words);
  const keyPair = await mnemonicToWalletKey(words);
  const publicKey = Buffer.from(keyPair.publicKey);
  keyPair.secretKey.fill(0);

  const contracts: Array<{ version: WalletVersion; address: Address }> = [
    {
      version: "V3R2",
      address: WalletContractV3R2.create({ workchain: 0, publicKey }).address,
    },
    {
      version: "V4R2",
      address: WalletContractV4.create({ workchain: 0, publicKey }).address,
    },
    {
      version: "V5R1",
      address: WalletContractV5R1.create({
        publicKey,
        walletId: {
          networkGlobalId: network === "mainnet" ? -239 : -3,
          context: { workchain: 0, walletVersion: "v5r1", subwalletNumber: 0 },
        },
      }).address,
    },
  ];

  return contracts.map(({ version, address }) => ({
    version,
    address,
    bounceable: formatAddress(address, network, true),
    nonBounceable: formatAddress(address, network, false),
  }));
}

export async function generateMnemonic(words: 12 | 24 = 24): Promise<string[]> {
  return mnemonicNew(words);
}

interface AssetInfo {
  nftCount?: number;
  nftNames?: string[];
  jettonCount?: number;
  jettonSymbols?: string[];
  eventCount?: number;
  lastActivity?: number;
}

async function fetchJson(url: string): Promise<any | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function checkAssets(
  wallet: DerivedWallet,
  network: Network,
): Promise<AssetInfo> {
  const base = network === "testnet"
    ? "https://testnet.tonapi.io"
    : "https://tonapi.io";
  const address = encodeURIComponent(wallet.nonBounceable);
  const [nfts, jettons, events] = await Promise.all([
    fetchJson(`${base}/v2/accounts/${address}/nfts?limit=8`),
    fetchJson(`${base}/v2/accounts/${address}/jettons?currencies=ton`),
    fetchJson(`${base}/v2/accounts/${address}/events?limit=5`),
  ]);

  const info: AssetInfo = {};
  if (nfts && Array.isArray(nfts.nft_items) && nfts.nft_items.length > 0) {
    info.nftCount = nfts.nft_items.length;
    info.nftNames = nfts.nft_items.slice(0, 3).map((item: any) =>
      item.metadata?.name || item.collection?.name || "NFT",
    );
  }
  if (jettons && Array.isArray(jettons.balances) && jettons.balances.length > 0) {
    info.jettonCount = jettons.balances.length;
    info.jettonSymbols = jettons.balances.slice(0, 3).map((entry: any) =>
      entry.jetton?.symbol || entry.jetton?.name || "жетон",
    );
  }
  if (events && Array.isArray(events.events) && events.events.length > 0) {
    info.eventCount = events.events.length;
    const timestamp = events.events[0]?.timestamp;
    if (typeof timestamp === "number") info.lastActivity = timestamp;
  }
  return info;
}

export async function checkWallet(
  wallet: DerivedWallet,
  network: Network,
  apiKey?: string,
): Promise<WalletCheck> {
  const client = getClient(network, apiKey);
  try {
    const state = await client.getContractState(wallet.address);
    const extraCurrencies = (state.extra_currencies || []).map(
      (entry) => `#${entry.id}: ${entry.amount}`,
    );
    // TON Center returns lt="0" for never-used addresses, not null.
    const hasHistory =
      state.lastTransaction !== null && state.lastTransaction.lt !== "0";
    const base: WalletCheck = {
      ...wallet,
      balanceTon: fromNano(state.balance),
      state: state.state,
      hasHistory,
      extraCurrencies,
    };
    const worthDeepCheck =
      hasHistory || state.balance > 0n || extraCurrencies.length > 0;
    if (!worthDeepCheck) return base;
    return { ...base, ...(await checkAssets(wallet, network)) };
  } catch (error) {
    return {
      ...wallet,
      error: error instanceof Error ? error.message : "Неизвестная ошибка API",
    };
  }
}

export async function checkWallets(
  wallets: DerivedWallet[],
  network: Network,
  apiKey?: string,
): Promise<WalletCheck[]> {
  const client = getClient(network, apiKey);

  return Promise.all(wallets.map(async (wallet): Promise<WalletCheck> => {
    try {
      const state = await client.getContractState(wallet.address);
      return {
        ...wallet,
        balanceTon: fromNano(state.balance),
        state: state.state,
      };
    } catch (error) {
      return {
        ...wallet,
        error: error instanceof Error ? error.message : "Неизвестная ошибка API",
      };
    }
  }));
}
