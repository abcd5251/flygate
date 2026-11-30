import type { ChainTx, LiveAddresses, Mandate, Scenario, TxSource } from "./types";

/**
 * Browser-safe QoreChain (diana testnet) layer: constants, `shortAddr`
 * and the `ChainPort` interface the pages use for every on-chain step. Nothing here may touch
 * keys or `@qorechain/sdk`. In Live mode the owner signs with their own QoreX wallet
 * (src/lib/qorex.ts) and the server signs only as FlyGate's agent and the merchant (ADR-0003).
 */

/** diana's EVM chain id. FlightEscrow's constructor refuses any other chain. */
export const DIANA_EVM_CHAIN_ID = 9800;
/** 1 uqor (6 decimals, bank) = 1e12 wei (18 decimals, EVM). */
export const WEI_PER_UQOR = BigInt(1_000_000_000_000);

export const CHAIN = {
  name: "QoreChain diana",
  chainId: "qorechain-diana",
  evmChainId: DIANA_EVM_CHAIN_ID,
  explorer: "https://explore.qore.network",
};

export const explorerAddressUrl = (address: string) => `${CHAIN.explorer}/address/${address}`;

export function shortAddr(a: string, head = 8, tail = 4) {
  return a.length > head + tail + 1 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a;
}

export function fakeHash() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function fakePnr() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}


/**
 * Live: who acts and the proof that the caller set this mandate. `owner` is the owner's qor1
 * address; `sessionKey` is the random key the owner's browser made when it set the mandate (its
 * hash is part of the on-chain mandateHash). Never sent anywhere but FlyGate's own server.
 */
export type LiveSession = { owner: string; sessionKey: string };

/** `bookingId` is the on-chain id fixed by the Live quote. */
export type BookingChainInput = { offerId: string; amountUsd: number; bookingId?: string; session?: LiveSession };
export type QuoteInput = { offerId: string; scenario: Scenario; mandate: Mandate; mandateHash?: string; session?: LiveSession };

/** One message for the owner's wallet: type URL and protobuf bytes in base64 (QoreX signAndBroadcast). */
export type WalletMessage = { typeUrl: string; value: string };
/** A transaction for the owner's QoreX wallet to show, sign and broadcast. */
export type WalletRequest = { chainId: string; messages: WalletMessage[]; gasLimit: number; memo: string };

/** An owner address in both encodings (the same 20 bytes). */
export type OwnerAddresses = { cosmos: string; evm: string };

/**
 * Live /mandate: what the owner's wallet signs. One tx: the deposit (a bank send into
 * FlightEscrow) and openMandate. `depositQor` is what leaves the wallet now; `budgetQor` is the
 * agent's budget after it lands.
 */
export type MandatePlan =
  | {
      ok: true;
      request: WalletRequest;
      mandateHash: string;
      owner: OwnerAddresses;
      agent: string;
      escrow: string;
      depositQor: string;
      budgetQor: string;
      ticketsUsed: number;
    }
  | { ok: false; code: string; reason: string };

/** Live: the closeMandate tx for the owner's wallet (revoke the agent, withdraw the budget). */
export type ClosePlan = { ok: true; request: WalletRequest; refundQor: string } | { ok: false; code: string; reason: string };

/** The owner's mandate for FlyGate's agent, as FlightEscrow reports it. */
export type OwnerMandate = {
  revoked: boolean;
  budgetQor: string;
  ticketsUsed: number;
  maxTickets: number;
  mandateHash: string;
  /** unix seconds */
  expiresAt: number;
};

/** The owner's wallet balance and mandate on diana (Live read). */
export type OwnerState =
  | { ok: true; owner: OwnerAddresses; balanceQor: string; mandate?: OwnerMandate }
  | { ok: false; code: string; reason: string };
/** `pnr` is hashed into the TicketProof the merchant signs. */
export type TicketInput = BookingChainInput & { pnr: string };

/**
 * The merchant's signed quote. Live: signed on the server with the merchant's registered
 * ML-DSA-87 key over the on-chain Quote; `bookingId` = keccak256(abi.encode(quote)) and
 * `priceQor` is the price at LIVE_QOR_PER_USD (D-14). `quoteId` names it for `verifyQuote`.
 */
export type CheckoutQuote =
  | { ok: true; quoteId: string; bookingId?: string; priceUsd: number; priceQor?: string; sigBytes: number; sigPreview: string; source: TxSource }
  | { ok: false; code: string; reason: string };

/** The quote signature check: pqcVerify via eth_call on diana (Live read). */
export type QuoteCheck = { ok: boolean; detail: string; source: TxSource; readResult?: string; code?: string };

/**
 * The ticket proof step. `release` is the payout the `Released` event of the same confirmTicket()
 * reports (same hash in Live). `sigBytes` / `sigPreview` are the merchant's TicketProof signature;
 * `verified` whether it checked out (Live: confirmTicket() succeeded).
 */
export type TicketProofResult = { proof: ChainTx; release: ChainTx; sigBytes?: number; sigPreview?: string; verified: boolean };
/** A tx found on-chain by its event log (0x hash), and its explorer link when its Cosmos hash was found. */
export type OnchainTxRef = { hash: string; explorerUrl?: string };

/** FlightEscrow's Status of one booking, as its events tell it. */
export type OnchainBookingState = "None" | "Locked" | "Released" | "Refunded";

/**
 * The booking-state query (Live read, no broadcast): what diana says happened to `bookingId`,
 * from its `Booked`, `Released` and `Refunded` events. After a reload the page asks this instead
 * of sending the step again (D-28). `deadline` (unix s) is when `refund()` opens for a Locked one.
 */
export type BookingStateResult =
  | {
      ok: true;
      source: "live";
      bookingId: string;
      state: OnchainBookingState;
      booked?: OnchainTxRef;
      released?: OnchainTxRef;
      refunded?: OnchainTxRef;
      deadline?: number;
    }
  | { ok: false; source: TxSource; code: string; reason: string };

/**
 * The Booking fails refund. Live: `tx` is the merchant-signed cancel() the agent EOA submitted;
 * the price goes back to the owner's budget in FlightEscrow, which the server then reads once:
 * `readResult` / `balanceQor` ("Live read"), or `readError` when that read failed.
 */
export type CancelResult = { tx: ChainTx; refundTo?: string; balanceQor?: string; readResult?: string; readError?: string };
/** `bookingId` is the Live quote the fare-cap check reads against. */
export type FareCapInput = { offerId: string; priceUsd: number; maxFareUsd: number; bookingId?: string; session?: LiveSession };

/** Result of the backup on-chain fare-cap check, run after the off-chain gate rejected a quote. */
export type FareCapCheck = {
  source: TxSource;
  /** Unused by Live, which reads with eth_call and sends nothing. */
  tx?: ChainTx;
  /** Live: the decoded `FareOverCap(maxFareWei, priceWei)` and the owner's budget before/after. */
  readResult?: string;
  /** Live: whether the contract refused with FareOverCap and the budget did not move. */
  ok?: boolean;
  code?: string;
  detail?: string;
};

/**
 * Whether this chain can run the demo. Live: what /api/live/status reports (public data only);
 * `escrow` is the FlightEscrow from the server config (`FLIGHT_ESCROW_ADDRESS`).
 */
export type ChainStatus = {
  available: boolean;
  reason?: string;
  escrow?: string;
  /** Explorer base URL; tx links are `${explorer}/tx/${hash}`. */
  explorer: string;
  addresses?: LiveAddresses;
};

/** Every agent and merchant step of /checkout goes through this port (`liveChain`, fetching /api/live/*). */
export interface ChainPort {
  /** The merchant signs the final quote. */
  signQuote(input: QuoteInput): Promise<CheckoutQuote>;
  /** pqcVerify on the signature of quote `quoteId`. */
  verifyQuote(input: QuoteInput & { quoteId?: string }): Promise<QuoteCheck>;
  lockFunds(input: BookingChainInput): Promise<ChainTx>;
  /** The merchant signs the TicketProof and confirmTicket() pays out (`release`, same tx). */
  confirmTicket(input: TicketInput): Promise<TicketProofResult>;
  /** The merchant cancels a locked booking and the escrow refunds the owner (Booking fails). */
  cancelBooking(input: BookingChainInput): Promise<CancelResult>;
  checkFareCap(input: FareCapInput): Promise<FareCapCheck>;
  /** Where a booking stands on-chain (read from diana). */
  bookingState(input: { bookingId: string }): Promise<BookingStateResult>;
  status(): Promise<ChainStatus>;
}

/** A live step that failed before the server could answer: no hash, no "Live tx" label. */
function liveFailure(reason: string, code: string): ChainTx {
  return { id: `live_${Date.now()}`, label: "Live request failed", msg: "", hash: "", kind: "owner", ok: false, code, reason, at: Date.now(), source: "live" };
}

/** What the browser shows when /api/live/status cannot be reached or answers 404. */
function unavailable(reason: string): ChainStatus {
  return { available: false, reason, explorer: CHAIN.explorer };
}

/**
 * POST one structured request to a Live route. When the server cannot answer (unreachable, 404
 * because LIVE_MODE is off, 400), `failed(reason, code)` builds the step's failure instead.
 */
async function postLive<T>(path: string, body: unknown, failed: (reason: string, code: string) => T): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return failed("Live server unreachable", "rpc error");
  }
  if (res.status === 404) return failed("LIVE_MODE is not on", "live unavailable");
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return failed(err.error ?? `HTTP ${res.status}`, `http ${res.status}`);
  }
  return (await res.json()) as T;
}

/**
 * Live mode: every agent and merchant step is a fetch to /api/live/*, where the server signs as
 * FlyGate's agent or the merchant and sends to diana. The owner signs with their own QoreX wallet
 * (`liveOwner`, src/lib/qorex.ts): the server never holds an owner key (ADR-0003). /checkout
 * steps send only ids (offerId, scenario, bookingId, pnr), the mandate and the owner's session
 * (D-08).
 */
export const liveChain: ChainPort = {
  async signQuote({ offerId, scenario, mandate, session }) {
    return postLive<CheckoutQuote>("/api/live/checkout", { step: "quote", offerId, scenario, mandate, ...session }, (reason, code) => ({ ok: false, code, reason }));
  },
  async verifyQuote({ quoteId }) {
    return postLive<QuoteCheck>("/api/live/checkout", { step: "verify", bookingId: quoteId }, (reason, code) => ({ ok: false, detail: reason, code, source: "live" }));
  },
  async lockFunds({ bookingId, session }) {
    return postLive("/api/live/checkout", { step: "lock", bookingId, sessionKey: session?.sessionKey }, liveFailure);
  },
  async confirmTicket({ bookingId, pnr, session }) {
    return postLive<TicketProofResult>("/api/live/checkout", { step: "proof", bookingId, pnr, sessionKey: session?.sessionKey }, (reason, code) => ({
      proof: liveFailure(reason, code),
      release: liveFailure(reason, code),
      verified: false,
    }));
  },
  async bookingState({ bookingId }) {
    return postLive<BookingStateResult>("/api/live/checkout", { step: "state", bookingId }, (reason, code) => ({ ok: false, source: "live", code, reason }));
  },
  async cancelBooking({ bookingId, session }) {
    return postLive<CancelResult>("/api/live/checkout", { step: "cancel", bookingId, sessionKey: session?.sessionKey }, (reason, code) => ({ tx: liveFailure(reason, code) }));
  },
  async checkFareCap({ bookingId }) {
    return postLive<FareCapCheck>("/api/live/checkout", { step: "farecap", bookingId }, (reason, code) => ({ source: "live", ok: false, code, detail: reason }));
  },
  async status() {
    let res: Response;
    try {
      res = await fetch("/api/live/status", { cache: "no-store" });
    } catch {
      return unavailable("Live server unreachable");
    }
    if (res.status === 404) return unavailable("LIVE_MODE is not on");
    if (!res.ok) return unavailable(`Live status failed (HTTP ${res.status})`);
    return (await res.json()) as ChainStatus;
  },
};

/**
 * Live, the owner's side: the server builds the transaction for the owner's QoreX wallet and
 * checks on diana what the wallet sent. `controlHash` is keccak256 of the browser's session key.
 */
export const liveOwner = {
  prepareMandate(input: { mandate: Mandate; owner: string; controlHash: string }) {
    return postLive<MandatePlan>("/api/live/mandate", { action: "prepare", ...input }, (reason, code) => ({ ok: false, code, reason }));
  },
  confirmMandate(input: { mandate: Mandate; owner: string; controlHash: string; txHash: string }) {
    return postLive<ChainTx>("/api/live/mandate", { action: "confirm", ...input }, liveFailure);
  },
  prepareClose(owner: string) {
    return postLive<ClosePlan>("/api/live/mandate", { action: "close", owner }, (reason, code) => ({ ok: false, code, reason }));
  },
  confirmClose(owner: string, txHash: string) {
    return postLive<ChainTx>("/api/live/mandate", { action: "closed", owner, txHash }, liveFailure);
  },
  state(owner: string) {
    return postLive<OwnerState>("/api/live/mandate", { action: "state", owner }, (reason, code) => ({ ok: false, code, reason }));
  },
};

