import "server-only";
import { decodeFunctionResult, keccak256, stringToBytes } from "viem";
import type { BookingStateResult, CheckoutQuote, OrderResult, QuoteCheck, TicketProofResult } from "@/lib/chain";
import {
  bookingId as bookingIdOf,
  Cabin as EscrowCabin,
  DIANA_CHAIN_ID,
  encodeBook,
  encodeCancel,
  encodeConfirmTicket,
  encodePqcVerify,
  FLIGHT_ESCROW_ABI,
  PQC_VERIFY_ABI,
  PQC_VERIFY_ADDRESS,
  quoteMessage,
  signCancelProof,
  signMessage,
  signTicketProof,
  unixDay,
  type Domain,
  type CancelProof,
  type Quote,
  type TicketProof,
} from "@/lib/escrow";
import { OFFER_CABIN_LABEL, CABIN_LABEL, usd } from "@/lib/mandate";
import type { Cabin, ChainTx, Mandate, Offer } from "@/lib/types";
import { DuffelError, type DuffelClient, type DuffelOffer, type DuffelOrder } from "../duffel/client";
import { orderOffer, toOffer } from "../duffel/offer";
import type { Hex, ServerChain } from "./chain";
import type { LiveConfig } from "./config";
import type { LiveKeys } from "./keys";
import {
  BadRequest,
  controlHashOf,
  mandateHashOf,
  parseMandate,
  parseOwner,
  parseSessionKey,
  readMandate,
  STEP_TIMEOUT_MS,
  type MandateState,
  type OwnerAccount,
} from "./mandate";
import { createBookingState } from "./recovery";
import { formatQor, usdToUqor, WEI_PER_UQOR } from "./money";
import { errorText, txFactory, type Clock, type StepResult, type TxText } from "./tx";

/**
 * Live /checkout (#21, Ticketed): one server operation per booking step. `quote` checks that the
 * caller set the owner's on-chain mandate (its session key), gets the offer's latest price from
 * Duffel (ADR-0004), signs an on-chain Quote with the merchant's registered ML-DSA-87 key and
 * fixes the bookingId; `verify` asks the pqcVerify precompile (eth_call, "Live read"); `lock` has
 * FlyGate's agent send book(), which moves the price out of the owner's deposited budget into
 * escrow; `proof` sends confirmTicket(), whose `Released` event is the payout, so `release` reuses
 * its hash. The booking-state query (#24) is a step here too.
 *
 * A trip's booking (ADR-0005) is quoted from the Duffel order the agent held, at the order's
 * latest price. Its `order` step pays that order once book() has locked the price; when Duffel
 * can't take the payment (the hold lapsed, the price moved past what is locked), the merchant
 * signs a CancelProof and cancel() returns the price to the owner's budget at once.
 *
 * Every broadcast is idempotent per (step, bookingId) (D-28) and never retried, and needs the
 * session key of the mandate the booking was quoted under.
 */
export const CHECKOUT_STEPS = ["quote", "verify", "lock", "order", "proof", "state"] as const;
export type CheckoutStep = (typeof CHECKOUT_STEPS)[number];

/** A quote is valid for 20 minutes, like the simulated one (D-15). */
export const QUOTE_TTL_SECONDS = 20 * 60;
/** Seconds the merchant has to confirm the ticket after book() (D-15). */
export const TICKET_WINDOW_SECONDS = 600;
/** The quote gives up on Duffel's latest answer for the offer after this long (ms). */
export const QUOTE_DUFFEL_TIMEOUT_MS = 10_000;
/** CancelProof reasonCode when the merchant could not pay the held Duffel order. */
export const CANCEL_PAYMENT_FAILED = 1;

const CABINS: Record<Cabin, EscrowCabin> = { economy: EscrowCabin.Economy, premium: EscrowCabin.PremiumEconomy, business: EscrowCabin.Business };
const BOOKING_ID_RE = /^0x[0-9a-fA-F]{64}$/;
const PNR_RE = /^[A-Z0-9]{5,8}$/;
const OFFER_ID_RE = /^off_[A-Za-z0-9_]{1,64}$/;
const ORDER_ID_RE = /^ord_[A-Za-z0-9_]{1,64}$/;

/** POST /api/live/checkout body: structured fields only; the server builds every tx (D-08). */
export interface CheckoutInput {
  step: unknown;
  /** The owner's qor1 address (quote). */
  owner?: unknown;
  /** The session key the owner's browser set the mandate with (every step but verify and state). */
  sessionKey?: unknown;
  /** A Duffel offer id from the agent's search. */
  offerId?: unknown;
  /** The Duffel order the agent held for a trip (ADR-0005); quoted instead of an offer. */
  orderId?: unknown;
  mandate?: unknown;
  bookingId?: unknown;
  pnr?: unknown;
}

export type CheckoutResponse = CheckoutQuote | QuoteCheck | ChainTx | OrderResult | TicketProofResult | BookingStateResult;

// ------------------------------------------------------------------ parsing

export function parseOfferId(raw: unknown): string {
  if (typeof raw !== "string" || !OFFER_ID_RE.test(raw)) throw new BadRequest("offerId must be a Duffel offer id (off_…)");
  return raw;
}

export function parseOrderId(raw: unknown): string {
  if (typeof raw !== "string" || !ORDER_ID_RE.test(raw)) throw new BadRequest("orderId must be a Duffel order id (ord_…)");
  return raw;
}

export function parseBookingId(raw: unknown): Hex {
  if (typeof raw !== "string" || !BOOKING_ID_RE.test(raw)) throw new BadRequest("bookingId must be a 32-byte 0x hash");
  return raw.toLowerCase() as Hex;
}

export function parsePnr(raw: unknown): string {
  if (typeof raw !== "string" || !PNR_RE.test(raw)) throw new BadRequest("pnr must be 5-8 uppercase letters or digits");
  return raw;
}

// ------------------------------------------------------------------ mapping (D-14, D-15)

/** An offer as FlightEscrow's Quote (D-15). Cities are the mandate's city codes. */
export function offerQuote(o: {
  offer: Offer & { cabin: Cabin };
  mandate: Mandate;
  merchant: Hex;
  /** FlyGate's agent: book()'s msg.sender. */
  agent: Hex;
  /** The owner whose mandate and budget the booking runs under; refunds go back to it. */
  owner: Hex;
  uqorPerUsd: bigint;
  nowMs: number;
}): Quote {
  return {
    merchant: o.merchant,
    agent: o.agent,
    owner: o.owner,
    offerId: keccak256(stringToBytes(o.offer.id)),
    priceWei: usdToUqor(o.offer.priceUsd, o.uqorPerUsd) * WEI_PER_UQOR,
    origin: o.mandate.origin.code,
    destination: o.mandate.destination.code,
    departDay: unixDay(o.offer.date),
    cabin: CABINS[o.offer.cabin],
    refundable: o.offer.refundable,
    expiresAt: BigInt(Math.floor(o.nowMs / 1000) + QUOTE_TTL_SECONDS),
    ticketWindow: TICKET_WINDOW_SECONDS,
  };
}

/** "3.89" for 3.89 QOR (formatQor without the unit). */
const qorNumber = (uqor: bigint) => formatQor(uqor).replace(/ QOR$/, "");
const sigPreview = (sig: Hex) => `${sig.slice(0, 42)}…`;
const sigBytes = (sig: Hex) => (sig.length - 2) / 2;

// ------------------------------------------------------------------ the service part

export interface CheckoutDeps {
  chain: ServerChain;
  duffel: DuffelClient;
  config: LiveConfig;
  clock: Clock;
  /** The deployed FlightEscrow when Live is available, else why not (cached status, D-27). */
  liveEscrow(): Promise<{ escrow: Hex } | { code: string; reason: string }>;
  keys(): Promise<LiveKeys>;
  /** Overrides QUOTE_DUFFEL_TIMEOUT_MS (tests). */
  duffelTimeoutMs?: number;
  /** Told once the merchant paid a held order (the trip it belongs to is then paid). */
  onOrderPaid?: (orderId: string, bookingReference: string) => void;
}

/** What the server keeps per quoted booking: everything later steps build their txs from. */
interface QuotedBooking {
  quote: Quote;
  signature: Hex;
  domain: Domain;
  owner: OwnerAccount;
  /** keccak256 of the session key the booking was quoted with; later steps must present that key. */
  controlHash: Hex;
  priceUsd: number;
  priceUqor: bigint;
  /** The held Duffel order this booking pays, when it was quoted from one (ADR-0005). */
  orderId?: string;
}

/** Why a caller may not act under an owner's mandate, or undefined when it may. */
export function mandateRefusal(state: MandateState, expectedHash: Hex, nowMs: number): { code: string; reason: string } | undefined {
  if (!state.exists) return { code: "no mandate", reason: "This account has no mandate for FlyGate's agent; sign one on /mandate first" };
  if (state.revoked) return { code: "mandate revoked", reason: "The owner closed this mandate; sign a new one on /mandate" };
  if (state.mandateHash.toLowerCase() !== expectedHash.toLowerCase()) {
    return { code: "not your session", reason: "The on-chain mandate was not set with this browser's session (or the rules changed); sign the mandate again here" };
  }
  if (Number(state.expiresAt) * 1000 < nowMs) return { code: "mandate expired", reason: "The mandate has expired; sign a new one on /mandate" };
  return undefined;
}

/**
 * The owner's on-chain mandate, when this session (its control hash) set it with these rules and
 * it is still open; else why the agent may not act under it. Search and quote both start here.
 */
export async function sessionMandate(
  chain: ServerChain,
  o: { escrow: Hex; mandate: Mandate; owner: Hex; agent: Hex; controlHash: Hex; nowMs: number },
): Promise<{ state: MandateState } | { code: string; reason: string }> {
  let state: MandateState;
  try {
    state = await readMandate(chain, o.escrow, o.owner, o.agent);
  } catch (err) {
    return { code: "rpc error", reason: `Could not read the owner's mandate: ${errorText(err)}` };
  }
  return mandateRefusal(state, mandateHashOf(o), o.nowMs) ?? { state };
}

const ESCROW_HOLD = "A booking that wasn't ticketed";

/** Why the mandate can't pay for this fare now, before anything is signed; undefined when it can. */
function spendRefusal(state: MandateState, priceUqor: bigint): { code: string; reason: string } | undefined {
  if (state.ticketsUsed >= state.maxTickets) {
    return { code: "no tickets left", reason: `This mandate's tickets are all used or held by a booking in escrow. ${ESCROW_HOLD} frees its ticket once refunded after its ticket window.` };
  }
  const budgetUqor = state.budgetWei / WEI_PER_UQOR;
  if (budgetUqor < priceUqor) {
    return {
      code: "budget too low",
      reason: `Your budget holds ${qorNumber(budgetUqor)} QOR but this fare is ${qorNumber(priceUqor)} QOR. ${ESCROW_HOLD} may still hold QOR in escrow; it returns to your budget once refunded after its ticket window.`,
    };
  }
  return undefined;
}

/** One cached step: whether it broadcast, and the response the client got. */
type Cached = { broadcast: boolean; response: CheckoutResponse; ok: boolean };

export function createCheckout({ chain, duffel, config, clock, liveEscrow, keys, duffelTimeoutMs = QUOTE_DUFFEL_TIMEOUT_MS, onOrderPaid }: CheckoutDeps) {
  const tx = txFactory(clock, config.network.explorer);
  const quotes = new Map<Hex, QuotedBooking>();
  /** Idempotency table, keyed `${step}:${bookingId}` (D-28). */
  const done = new Map<string, Promise<Cached>>();

  /**
   * Runs a broadcasting step once per (step, bookingId). A repeat (StrictMode, double click,
   * second tab) gets the first call's response; only refusals before any broadcast are dropped,
   * so they may be tried again.
   */
  async function once(step: CheckoutStep, id: Hex, run: () => Promise<Cached>, onError: (err: unknown) => Cached): Promise<CheckoutResponse> {
    const key = `${step}:${id}`;
    const existing = done.get(key);
    if (existing) return (await existing).response;
    // Sends never throw (ServerChain contract): an exception is kept like a failed broadcast.
    const p = run().catch(onError);
    done.set(key, p);
    const r = await p;
    if (!r.broadcast && done.get(key) === p) done.delete(key);
    return r.response;
  }

  function refusedQuote(code: string, reason: string): CheckoutQuote {
    return { ok: false, code, reason };
  }

  /** Duffel's answer within duffelTimeoutMs, or the DuffelError saying why not. */
  async function fromDuffel<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), duffelTimeoutMs);
    try {
      return await call(abort.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  const duffelText = (err: unknown) => (err instanceof DuffelError ? `${err.code} · ${err.message}` : errorText(err));

  /** The held order as an offer at its latest price, or why it can't be quoted. */
  async function heldOrder(orderId: string): Promise<{ offer: Offer } | { code: string; reason: string }> {
    let order: DuffelOrder | undefined;
    try {
      order = await fromDuffel((signal) => duffel.getOrder(orderId, signal));
    } catch (err) {
      return { code: "duffel error", reason: `Could not get the held order from Duffel: ${duffelText(err)}` };
    }
    if (!order || order.cancelled_at) return { code: "hold gone", reason: "Duffel no longer holds this order; start a new trip" };
    if (!order.payment_status.awaiting_payment) return { code: "already paid", reason: "This order is already paid; nothing was signed" };
    const payBy = Date.parse(order.payment_status.payment_required_by ?? "");
    if (!(payBy > clock.now())) return { code: "hold expired", reason: "The hold on this flight has lapsed; start a new trip" };
    const offer = orderOffer(order, config.usdPer);
    if (!offer) return { code: "unsupported offer", reason: `FlyGate can't price this order (${order.total_currency})` };
    return { offer };
  }

  async function quote(input: CheckoutInput): Promise<CheckoutQuote> {
    const orderId = input.orderId === undefined ? undefined : parseOrderId(input.orderId);
    const offerId = orderId ?? parseOfferId(input.offerId);
    const mandate = parseMandate(input.mandate);
    const owner = parseOwner(input.owner);
    const controlHash = controlHashOf(parseSessionKey(input.sessionKey));
    const live = await liveEscrow();
    if (!("escrow" in live)) return refusedQuote(live.code, live.reason);
    const k = await keys();
    const agent = k.roles.agent.signer.address;
    // Only the browser that set the owner's on-chain mandate may make the agent book under it.
    const held = await sessionMandate(chain, { escrow: live.escrow, mandate, owner: owner.evm, agent, controlHash, nowMs: clock.now() });
    if (!("state" in held)) return refusedQuote(held.code, held.reason);

    // The price is Duffel's latest for this order or offer, never one the browser sent (ADR-0004).
    let offer: Offer;
    if (orderId) {
      const held = await heldOrder(orderId);
      if (!("offer" in held)) return refusedQuote(held.code, held.reason);
      offer = held.offer;
    } else {
      let latest: DuffelOffer | undefined;
      try {
        latest = await fromDuffel((signal) => duffel.getOffer(offerId, signal));
      } catch (err) {
        return refusedQuote("duffel error", `Could not get the offer from Duffel: ${duffelText(err)}`);
      }
      if (!latest || !(Date.parse(latest.expires_at) > clock.now())) return refusedQuote("offer expired", "Duffel no longer sells this offer; search again");
      const mapped = toOffer(latest, config.usdPer);
      if (!mapped) return refusedQuote("unsupported offer", `FlyGate can't price this offer (${latest.total_currency}); pick another`);
      offer = mapped;
    }
    if (offer.cabin === "first") {
      return refusedQuote("cabin not allowed", `This offer is ${OFFER_CABIN_LABEL[offer.cabin]}, outside your mandate's ${CABIN_LABEL[mandate.cabin]}; the agent won't book it`);
    }
    const priceUsd = offer.priceUsd;
    const priceUqor = usdToUqor(priceUsd, config.uqorPerUsd);
    // book() would revert on either; say why while nothing is signed or sent.
    const cannotPay = spendRefusal(held.state, priceUqor);
    if (cannotPay) return refusedQuote(cannotPay.code, cannotPay.reason);
    const q = offerQuote({
      offer: { ...offer, cabin: offer.cabin },
      mandate,
      merchant: k.roles.merchant.account.evm,
      agent,
      owner: owner.evm,
      uqorPerUsd: config.uqorPerUsd,
      nowMs: clock.now(),
    });
    const domain: Domain = { chainId: DIANA_CHAIN_ID, escrow: live.escrow };
    // bookingId hashes the quote, which has no nonce: two quotes for the same offer in the same
    // second (e.g. Try again after a refusal) would share an id, and with it the first one's
    // idempotent lock/proof results. Move expiresAt on by a second until the id is new.
    while (quotes.has(bookingIdOf(q))) q.expiresAt += BigInt(1);
    // The merchant's bootstrap-registered key, the one pqcKeyStatus returns (D-32).
    const signature = signMessage(quoteMessage(q, domain), k.merchantPqc.secretKey);
    const id = bookingIdOf(q);
    quotes.set(id, { quote: q, signature, domain, owner, controlHash, priceUsd, priceUqor, ...(orderId ? { orderId } : {}) });
    return { ok: true, quoteId: id, bookingId: id, priceUsd, priceQor: qorNumber(priceUqor), sigBytes: sigBytes(signature), sigPreview: sigPreview(signature), source: "live" };
  }

  /** The quoted booking, when the caller presents the session key it was quoted with. */
  function sessionBooking(input: CheckoutInput, id: Hex): { b?: QuotedBooking; refusal?: { code: string; reason: string } } {
    const b = quotes.get(id);
    if (!b) return { refusal: { code: "unknown booking", reason: "The server has no quote for this booking; nothing was sent" } };
    const key = parseSessionKey(input.sessionKey);
    if (controlHashOf(key) !== b.controlHash) return { b, refusal: { code: "not your session", reason: "This booking was quoted for another session; nothing was sent" } };
    return { b };
  }

  async function verify(input: CheckoutInput): Promise<QuoteCheck> {
    const id = parseBookingId(input.bookingId);
    const b = quotes.get(id);
    if (!b) return { ok: false, source: "live", code: "unknown booking", detail: "The server has no quote for this booking; sign the quote again" };
    const k = await keys();
    const data = encodePqcVerify(k.merchantPqc.publicKey, b.signature, quoteMessage(b.quote, b.domain));
    try {
      const r = await chain.ethCall({ to: PQC_VERIFY_ADDRESS, data });
      if (r.status !== "success") {
        return { ok: false, source: "live", code: "eth_call reverted", detail: `pqcVerify eth_call reverted: ${r.reason}` };
      }
      const valid = decodeFunctionResult({ abi: PQC_VERIFY_ABI, functionName: "pqcVerify", data: r.data });
      const readResult = `pqcVerify(merchant key, quote, signature) → ${valid}`;
      return { ok: valid, source: "live", readResult, detail: `${readResult} · eth_call on diana`, code: valid ? undefined : "invalid signature" };
    } catch (err) {
      return { ok: false, source: "live", code: "rpc error", detail: `pqcVerify eth_call failed: ${errorText(err)}` };
    }
  }

  function lockText(b: QuotedBooking): TxText {
    return { label: `Escrow ${usd(b.priceUsd)} (≈ ${formatQor(b.priceUqor)}) from your budget`, msg: "FlyGate agent → FlightEscrow.book()" };
  }

  async function lock(input: CheckoutInput): Promise<ChainTx> {
    const id = parseBookingId(input.bookingId);
    const unknown = { label: "Escrow payment", msg: "FlightEscrow.book()" };
    const { b, refusal } = sessionBooking(input, id);
    const asCached = (r: StepResult): Cached => ({ broadcast: r.broadcast, response: r.tx, ok: r.tx.ok });
    if (refusal) return tx.refused("agent", b ? lockText(b) : unknown, refusal.code, refusal.reason).tx;
    const run = async (): Promise<Cached> => {
      const text = lockText(b!);
      const live = await liveEscrow();
      if (!("escrow" in live)) return asCached(tx.refused("agent", text, live.code, live.reason));
      // FlyGate's agent sends book() and pays its gas; the price comes out of the owner's budget.
      const data = encodeBook(b!.quote, b!.signature);
      return asCached(tx.fromOutcome("agent", text, await chain.sendEvm("agent", { to: b!.domain.escrow, data, errorAbi: FLIGHT_ESCROW_ABI }, { timeoutMs: STEP_TIMEOUT_MS })));
    };
    return (await once("lock", id, run, (err) => ({ broadcast: true, ok: false, response: tx.refused("agent", lockText(b!), "internal error", errorText(err)).tx }))) as ChainTx;
  }

  const CANCEL_TEXT: TxText = { label: "Refund to your budget", msg: "FlightEscrow.cancel() · merchant CancelProof · submitted by agent" };

  /**
   * The merchant could not pay the held order after book(): it signs a CancelProof and cancel()
   * moves the locked price back to the owner's budget (D-18). Never retried; a failed cancel
   * leaves the booking for refund() after its ticket window (pnpm live:sweep).
   */
  async function cancelBooking(id: Hex, b: QuotedBooking, code: string, reason: string): Promise<Cached> {
    const k = await keys();
    const c: CancelProof = { bookingId: id, reasonCode: CANCEL_PAYMENT_FAILED };
    const signature = signCancelProof(c, b.domain, k.merchantPqc);
    const o = await chain.sendEvm("agent", { to: b.domain.escrow, data: encodeCancel(c, signature), errorAbi: FLIGHT_ESCROW_ABI }, { timeoutMs: STEP_TIMEOUT_MS });
    const refund = tx.fromOutcome("merchant", CANCEL_TEXT, o).tx;
    const refundText = refund.ok ? `${reason}. cancel() returned ${qorNumber(b.priceUqor)} QOR to your budget.` : `${reason}. cancel() failed too (${refund.code ?? "failed"}); the QOR returns after the ticket window.`;
    return { broadcast: true, ok: false, response: { ok: false, code, reason: refundText, refund } satisfies OrderResult };
  }

  /**
   * Pays the held Duffel order of a locked booking (ADR-0005). Sent once per booking and never
   * retried: a repeat reads the order and answers with its booking reference when it is paid.
   */
  async function order(input: CheckoutInput): Promise<OrderResult> {
    const id = parseBookingId(input.bookingId);
    const { b, refusal } = sessionBooking(input, id);
    if (refusal) return { ok: false, ...refusal };
    if (!b!.orderId) return { ok: false, code: "no order", reason: "This booking was not quoted from a held Duffel order; nothing was paid" };
    const booking = b!;
    const orderId = booking.orderId!;
    const refused = (code: string, reason: string): Cached => ({ broadcast: false, ok: false, response: { ok: false, code, reason } });
    const paid = (o: DuffelOrder): Cached => {
      const ref = o.booking_reference ?? "";
      onOrderPaid?.(orderId, ref);
      return { broadcast: true, ok: true, response: { ok: true, orderId, bookingReference: ref, amount: `${o.total_amount} ${o.total_currency}` } };
    };
    const run = async (): Promise<Cached> => {
      const locked = done.get(`lock:${id}`);
      if (!locked || !(await locked).ok) return refused("out of order", "book() has not succeeded for this booking; nothing was paid");
      let o: DuffelOrder | undefined;
      try {
        o = await fromDuffel((signal) => duffel.getOrder(orderId, signal));
      } catch (err) {
        return refused("duffel error", `Could not read the held order from Duffel: ${duffelText(err)}; nothing was paid`);
      }
      if (o && !o.payment_status.awaiting_payment && o.booking_reference) return paid(o);
      if (!o || o.cancelled_at) return cancelBooking(id, booking, "hold gone", "Duffel no longer holds this order");
      if (!(Date.parse(o.payment_status.payment_required_by ?? "") > clock.now())) return cancelBooking(id, booking, "hold expired", "The hold lapsed before payment");
      const now = orderOffer(o, config.usdPer);
      if (!now || now.priceUsd > booking.priceUsd) {
        const asks = now ? usd(now.priceUsd) : `${o.total_amount} ${o.total_currency}`;
        return cancelBooking(id, booking, "price changed", `Duffel now asks ${asks} for this order, more than the ${usd(booking.priceUsd)} locked in escrow`);
      }
      let payError: unknown;
      try {
        await fromDuffel((signal) => duffel.payOrder(orderId, { amount: o.total_amount, currency: o.total_currency }, signal));
      } catch (err) {
        payError = err;
      }
      // Whether or not the call answered, the order says if the payment went through.
      let after: DuffelOrder | undefined;
      try {
        after = await fromDuffel((signal) => duffel.getOrder(orderId, signal));
      } catch (err) {
        return { broadcast: true, ok: false, response: { ok: false, code: "duffel error", reason: `Payment sent, but the order could not be read back: ${duffelText(err)}. Nothing was sent again; check the order in Duffel.` } };
      }
      if (after && !after.payment_status.awaiting_payment && after.booking_reference) return paid(after);
      return cancelBooking(id, booking, "payment failed", `Duffel did not take the payment${payError ? ` (${duffelText(payError)})` : ""}`);
    };
    const onError = (err: unknown): Cached => ({ broadcast: true, ok: false, response: { ok: false, code: "internal error", reason: errorText(err) } });
    return (await once("order", id, run, onError)) as OrderResult;
  }

  const PROOF_TEXT: TxText = { label: "Ticket proof on-chain", msg: "FlightEscrow.confirmTicket() · submitted by agent" };
  const RELEASE_TEXT: TxText = { label: "Payout to merchant", msg: "Released · FlightEscrow.confirmTicket()" };

  /** The payout is the `Released` event of the confirmTicket() tx: same hash, same outcome (D-16). */
  function withRelease(proof: ChainTx, sig?: Hex): TicketProofResult {
    const release: ChainTx = { ...proof, ...RELEASE_TEXT, id: `${proof.id}_released`, kind: "contract" };
    return { proof, release, verified: proof.ok, ...(sig ? { sigBytes: sigBytes(sig), sigPreview: sigPreview(sig) } : {}) };
  }

  async function proof(input: CheckoutInput): Promise<TicketProofResult> {
    const id = parseBookingId(input.bookingId);
    const pnr = parsePnr(input.pnr);
    const refused = (code: string, reason: string): Cached => {
      const t = tx.refused("merchant", PROOF_TEXT, code, reason).tx;
      return { broadcast: false, ok: false, response: withRelease(t) };
    };
    const { b, refusal } = sessionBooking(input, id);
    if (refusal) return refused(refusal.code, refusal.reason).response as TicketProofResult;
    const run = async (): Promise<Cached> => {
      if (!b) return refused("unknown booking", "The server has no quote for this booking; nothing was sent");
      const locked = done.get(`lock:${id}`);
      if (!locked || !(await locked).ok) return refused("out of order", "book() has not succeeded for this booking; nothing was sent");
      // A held order's ticket is the one Duffel issued: the proof carries its booking reference.
      let ref = pnr;
      if (b.orderId) {
        const ordered = done.get(`order:${id}`);
        const r = ordered ? ((await ordered).response as OrderResult) : undefined;
        if (!r?.ok) return refused("out of order", "The held order has not been paid for this booking; nothing was sent");
        ref = r.bookingReference;
      }
      const k = await keys();
      const ticket: TicketProof = { bookingId: id, pnrHash: keccak256(stringToBytes(ref)), issuedAt: BigInt(Math.floor(clock.now() / 1000)) };
      const signature = signTicketProof(ticket, b.domain, k.merchantPqc);
      // Anyone may submit the merchant-signed proof; the agent's EOA does (D-19).
      const o = await chain.sendEvm("agent", { to: b.domain.escrow, data: encodeConfirmTicket(ticket, signature), errorAbi: FLIGHT_ESCROW_ABI }, { timeoutMs: STEP_TIMEOUT_MS });
      const r = tx.fromOutcome("merchant", PROOF_TEXT, o);
      return { broadcast: r.broadcast, ok: r.tx.ok, response: withRelease(r.tx, signature) };
    };
    const onError = (err: unknown): Cached => ({ ...refused("internal error", errorText(err)), broadcast: true });
    return (await once("proof", id, run, onError)) as TicketProofResult;
  }

  /** The booking-state query (#24): a read; waits for this booking's in-flight broadcasts first. */
  const stateOf = createBookingState({
    chain,
    explorer: config.network.explorer,
    deployBlock: config.deployBlock,
    liveEscrow,
    async settle(id) {
      const pending = [...done].filter(([key]) => key.endsWith(`:${id}`)).map(([, p]) => p);
      await Promise.all(pending);
    },
  });
  const state = (input: CheckoutInput) => stateOf(parseBookingId(input.bookingId));

  async function checkout(input: CheckoutInput): Promise<CheckoutResponse> {
    const step = input.step;
    if (typeof step !== "string" || !(CHECKOUT_STEPS as readonly string[]).includes(step)) {
      throw new BadRequest(`step must be one of ${CHECKOUT_STEPS.join(", ")}`);
    }
    switch (step as CheckoutStep) {
      case "quote":
        return quote(input);
      case "verify":
        return verify(input);
      case "lock":
        return lock(input);
      case "order":
        return order(input);
      case "proof":
        return proof(input);
      case "state":
        return state(input);
    }
  }

  return { checkout, quote, verify, lock, order, proof, state };
}

