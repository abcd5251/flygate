import "server-only";

/**
 * Live server settings, read from the server environment (`.env.local` via Next.js, never a
 * `NEXT_PUBLIC_` variable). Reading only: unlike scripts/bootstrap/env.ts this never generates or
 * writes a mnemonic. There is no fallback escrow address: Live is unavailable without one (D-02).
 */

/**
 * The roles the server holds keys for: FlyGate's agent (it books and pays every fee) and the
 * demo merchant. Never the owner: owners sign with their own QoreX wallet (ADR-0003).
 */
export const LIVE_ROLES = ["agent", "merchant"] as const;
export type LiveRole = (typeof LIVE_ROLES)[number];

export const MNEMONIC_VARS: Record<LiveRole, string> = {
  agent: "AGENT_MNEMONIC",
  merchant: "MERCHANT_MNEMONIC",
};

export const LIVE_DEFAULTS = {
  chainId: "qorechain-diana",
  rpc: "https://rpc-testnet.qore.host",
  rest: "https://api-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
  /** 1 US$ = 0.01 QOR (D-14). */
  qorPerUsd: "0.01",
} as const;

export interface LiveNetwork {
  chainId: string;
  rpc: string;
  rest: string;
  evmRpc: string;
  explorer: string;
}

export interface LiveConfig {
  /** `LIVE_MODE=on`. Every Live route answers 404 otherwise (D-08). */
  liveMode: boolean;
  /** Mnemonics that are set. Secrets: never log or return them. */
  mnemonics: Partial<Record<LiveRole, string>>;
  /** FLIGHT_ESCROW_ADDRESS exactly as set (validated by the status check), or undefined. */
  escrowAddress?: string;
  /** FLIGHT_ESCROW_DEPLOY_BLOCK, the first block to scan for FlightEscrow logs. */
  deployBlock?: bigint;
  /** uqor per US$ (LIVE_QOR_PER_USD in QOR, 6 decimals). */
  uqorPerUsd: bigint;
  network: LiveNetwork;
  /** DUFFEL_TEST_TOKEN: the agent searches Duffel test mode with it. Secret: never log or return it. */
  duffelToken?: string;
  /** US$ per unit of each currency Duffel may price in (ADR-0004); FX_USD_RATES overrides. */
  usdPer: Record<string, number>;
  /** Settings that are set but unusable (the status check reports the first one). */
  problems: string[];
}

/** Fixed rates, US$ per unit (late 2026, rounded). Offers in any other currency are dropped. */
export const DEFAULT_USD_PER: Record<string, number> = { USD: 1, EUR: 1.05, GBP: 1.27, TWD: 0.031, JPY: 0.0067 };

/** FX_USD_RATES="EUR=1.08,GBP=1.3" on top of the defaults. */
export function parseUsdRates(value: string | undefined): { usdPer: Record<string, number>; problem?: string } {
  const usdPer = { ...DEFAULT_USD_PER };
  if (!value) return { usdPer };
  for (const part of value.split(",")) {
    const m = /^\s*([A-Z]{3})\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (!m || Number(m[2]) <= 0) return { usdPer: { ...DEFAULT_USD_PER }, problem: 'FX_USD_RATES must look like "EUR=1.05,GBP=1.27"' };
    usdPer[m[1]] = Number(m[2]);
  }
  return { usdPer };
}

export type Env = Record<string, string | undefined>;

/** "0.01" QOR -> 10_000 uqor. Accepts up to 6 decimals; anything else is a config error. */
export function parseQorAmount(value: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (!m) throw new Error(`Not a QOR amount with at most 6 decimals: "${value}"`);
  return BigInt(m[1]) * BigInt(1_000_000) + BigInt((m[2] ?? "").padEnd(6, "0"));
}

export function readLiveConfig(env: Env): LiveConfig {
  const get = (key: string) => {
    const v = env[key]?.trim();
    return v ? v : undefined;
  };
  const mnemonics: Partial<Record<LiveRole, string>> = {};
  for (const role of LIVE_ROLES) {
    const value = get(MNEMONIC_VARS[role]);
    if (value) mnemonics[role] = value;
  }
  const problems: string[] = [];
  const block = get("FLIGHT_ESCROW_DEPLOY_BLOCK");
  if (block && !/^\d+$/.test(block)) problems.push("FLIGHT_ESCROW_DEPLOY_BLOCK is not a block number");
  let uqorPerUsd = parseQorAmount(LIVE_DEFAULTS.qorPerUsd);
  const rate = get("LIVE_QOR_PER_USD");
  if (rate) {
    try {
      uqorPerUsd = parseQorAmount(rate);
      if (uqorPerUsd === BigInt(0)) problems.push("LIVE_QOR_PER_USD must be above 0");
    } catch {
      problems.push("LIVE_QOR_PER_USD is not a QOR amount (e.g. 0.01)");
    }
  }
  const fx = parseUsdRates(get("FX_USD_RATES"));
  if (fx.problem) problems.push(fx.problem);
  return {
    liveMode: get("LIVE_MODE") === "on",
    duffelToken: get("DUFFEL_TEST_TOKEN"),
    usdPer: fx.usdPer,
    mnemonics,
    escrowAddress: get("FLIGHT_ESCROW_ADDRESS"),
    deployBlock: block && /^\d+$/.test(block) ? BigInt(block) : undefined,
    uqorPerUsd,
    problems,
    network: {
      chainId: get("QORE_CHAIN_ID") ?? LIVE_DEFAULTS.chainId,
      rpc: get("QORE_RPC_URL") ?? LIVE_DEFAULTS.rpc,
      rest: get("QORE_REST_URL") ?? LIVE_DEFAULTS.rest,
      evmRpc: get("QORE_EVM_RPC_URL") ?? LIVE_DEFAULTS.evmRpc,
      explorer: (get("QORE_EXPLORER_URL") ?? LIVE_DEFAULTS.explorer).replace(/\/+$/, ""),
    },
  };
}
