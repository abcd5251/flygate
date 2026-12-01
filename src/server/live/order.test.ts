import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, keccak256, stringToBytes, type Hex } from "viem";
import type { CheckoutQuote, OrderResult, TicketProofResult } from "@/lib/chain";
import { FLIGHT_ESCROW_ABI } from "@/lib/escrow";
import { defaultMandate } from "@/lib/mandate";
import type { ChainTx } from "@/lib/types";
import { DuffelError, type DuffelOffer } from "../duffel/client";
import { FakeDuffel } from "../duffel/fake";
import type { EvmTxRequest } from "./chain";
import { readLiveConfig } from "./config";
import type { FakeChain } from "./fake-chain";
import { createLiveService } from "./service";
import { BR196, env, healthyChain, NOW_MS, offersOn, roles, SESSION_KEY } from "./test-fixtures";

/** Every recorded offer can be held until Dec 1 11:50 (NOW_MS is Dec 1 00:00). */
const holdable = (o: DuffelOffer): DuffelOffer => ({ ...o, payment_requirements: { requires_instant_payment: false, payment_required_by: "2026-12-01T11:50:00Z", price_guarantee_expires_at: null } });

async function setup(now = NOW_MS) {
  const offers = (date: string) => offersOn(date).map(holdable);
  const duffel = new FakeDuffel(offers, () => ["2026-12-20", "2026-12-21", "2026-12-22"].flatMap(offers));
  const order = await duffel.createHoldOrder(BR196, []);
  const chain = await healthyChain();
  const paid: Array<[string, string]> = [];
  let clock = now;
  const svc = createLiveService({ chain, duffel, config: readLiveConfig(env()), clock: { now: () => clock }, onOrderPaid: (id, ref) => paid.push([id, ref]) });
  return { svc, duffel, chain, orderId: order.id, paid, setNow: (ms: number) => (clock = ms) };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const quote = async (s: Setup, over: Record<string, unknown> = {}) =>
  (await s.svc.checkout({ step: "quote", orderId: s.orderId, mandate: defaultMandate(), owner: (await roles).owner.cosmos, sessionKey: SESSION_KEY, ...over })) as CheckoutQuote & { ok: true; bookingId: Hex };
const lock = (s: Setup, bookingId: string) => s.svc.checkout({ step: "lock", bookingId, sessionKey: SESSION_KEY }) as Promise<ChainTx>;
const pay = (s: Setup, bookingId: string, sessionKey: string = SESSION_KEY) => s.svc.checkout({ step: "order", bookingId, sessionKey }) as Promise<OrderResult>;
const proof = (s: Setup, bookingId: string) => s.svc.checkout({ step: "proof", bookingId, pnr: "WRONG1", sessionKey: SESSION_KEY }) as Promise<TicketProofResult>;
const functionsSent = (chain: FakeChain) => chain.broadcasts().map((c) => decodeFunctionData({ abi: FLIGHT_ESCROW_ABI, data: (c.args[1] as EvmTxRequest).data }).functionName);

test("a held order is quoted at its latest price, paid only after book() locked it, and its ticket proof carries Duffel's booking reference", async () => {
  const s = await setup();
  const q = await quote(s);
  assert.equal(q.ok, true, JSON.stringify(q));
  assert.equal(q.priceUsd, 320);

  // Not before the price is locked in escrow.
  const early = await pay(s, q.bookingId);
  assert.deepEqual(early.ok ? undefined : early.code, "out of order");
  assert.equal(s.duffel.payments.length, 0);

  assert.equal((await lock(s, q.bookingId)).ok, true);
  const r = await pay(s, q.bookingId);
  assert.deepEqual(r, { ok: true, orderId: s.orderId, bookingReference: "FAKE01", amount: "319.50 USD" });
  assert.deepEqual(s.duffel.payments, [{ orderId: s.orderId, amount: "319.50", currency: "USD" }]);
  assert.deepEqual(s.paid, [[s.orderId, "FAKE01"]]);

  // The proof hashes the airline's reference, not whatever the browser sent.
  const p = await proof(s, q.bookingId);
  assert.equal(p.proof.ok, true);
  const sent = s.chain.broadcasts()[1].args[1] as EvmTxRequest;
  const args = decodeFunctionData({ abi: FLIGHT_ESCROW_ABI, data: sent.data }).args as unknown as [{ pnrHash: Hex }];
  assert.equal(args[0].pnrHash, keccak256(stringToBytes("FAKE01")));
  assert.deepEqual(functionsSent(s.chain), ["book", "confirmTicket"]);
});

test("the order step pays once: a repeat answers with the same reference and pays nothing more", async () => {
  const s = await setup();
  const q = await quote(s);
  await lock(s, q.bookingId);
  const [a, b] = await Promise.all([pay(s, q.bookingId), pay(s, q.bookingId)]);
  assert.deepEqual(a, b);
  assert.equal((await pay(s, q.bookingId)).ok, true);
  assert.equal(s.duffel.payments.length, 1);
});

test("the ticket proof of a held order waits for the payment", async () => {
  const s = await setup();
  const q = await quote(s);
  await lock(s, q.bookingId);
  const p = await proof(s, q.bookingId);
  assert.equal(p.proof.ok, false);
  assert.equal(p.proof.code, "out of order");
  assert.deepEqual(functionsSent(s.chain), ["book"]);
});

test("when the held price rose past what is locked, nothing is paid and cancel() refunds the budget at once", async () => {
  const s = await setup();
  const q = await quote(s);
  await lock(s, q.bookingId);
  s.duffel.repriceOrder(s.orderId, "389.00");
  const r = await pay(s, q.bookingId);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "price changed");
  assert.match(r.reason, /Duffel now asks US\$389 for this order, more than the US\$320 locked in escrow\. cancel\(\) returned 3\.2 QOR to your budget/);
  assert.equal(r.refund?.ok, true);
  assert.equal(s.duffel.payments.length, 0);
  assert.deepEqual(functionsSent(s.chain), ["book", "cancel"]);
});

test("when Duffel refuses the payment, cancel() refunds the budget; the refusal is never retried", async () => {
  const s = await setup();
  const q = await quote(s);
  await lock(s, q.bookingId);
  s.duffel.refusePayments(new DuffelError("Insufficient balance", "insufficient_balance"));
  const r = await pay(s, q.bookingId);
  assert.deepEqual(r.ok ? undefined : r.code, "payment failed");
  assert.match(r.ok ? "" : r.reason, /insufficient_balance/);
  s.duffel.refusePayments(undefined);
  assert.equal((await pay(s, q.bookingId)).ok, false, "the repeat gets the first answer");
  assert.equal(s.duffel.payments.length, 1);
  assert.deepEqual(functionsSent(s.chain), ["book", "cancel"]);
});

test("a hold that lapsed is refused at the quote, before anything is signed", async () => {
  const s = await setup(Date.parse("2026-12-01T11:50:00Z"));
  const q = (await quote(s)) as CheckoutQuote;
  assert.deepEqual(q.ok ? undefined : q.code, "hold expired");
  assert.equal(s.chain.broadcasts().length, 0);
});

test("an order already paid, or one Duffel doesn't know, is refused at the quote", async () => {
  const s = await setup();
  const q = await quote(s);
  await lock(s, q.bookingId);
  await pay(s, q.bookingId);
  const again = (await quote(s)) as CheckoutQuote;
  assert.deepEqual(again.ok ? undefined : again.code, "already paid");
  const unknown = (await quote(s, { orderId: "ord_nope" })) as CheckoutQuote;
  assert.deepEqual(unknown.ok ? undefined : unknown.code, "hold gone");
});

test("a booking quoted from an offer has no order to pay", async () => {
  const s = await setup();
  const q = await quote(s, { orderId: undefined, offerId: BR196 });
  const r = await pay(s, q.bookingId);
  assert.deepEqual(r.ok ? undefined : r.code, "no order");
});
