import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultMandate } from "@/lib/mandate";
import { sealPassenger } from "@/lib/pq";
import type { Mandate, PassengerInput } from "@/lib/types";
import { DuffelError, type DuffelOffer } from "../duffel/client";
import { FakeDuffel } from "../duffel/fake";
import { readLiveConfig } from "../live/config";
import { BR196, env, MNEMONICS, NOW_MS, offersOn, recordedOffers } from "../live/test-fixtures";
import { handleGetTrip, handleStartTrip } from "./index";
import { merchantKem } from "./kem";
import { linkSigner } from "./link";
import type { Mail, Mailer } from "./mail";
import { createTripService, type TripService } from "./service";
import { memoryTripStore, type TripStore } from "./store";

const PASSENGER: PassengerInput = { surname: "Chen", givenName: "Mei", passportNo: "312345678", nationality: "TWN", bornOn: "1990-04-02", gender: "f", phone: "+886912345678" };
const EMAIL = "Owner@Example.com";
const KEM = merchantKem(MNEMONICS.MERCHANT_MNEMONIC);

class Outbox implements Mailer {
  readonly sent: Mail[] = [];
  constructor(private readonly ok = true) {}
  async send(mail: Mail) {
    this.sent.push(mail);
    return this.ok ? ({ sent: true } as const) : ({ sent: false, reason: "RESEND_API_KEY is not set on the server" } as const);
  }
}

/**
 * BR 196 (US$320, refundable, nonstop) is the agent's pick on Dec 20. In the recording only some
 * offers carry a price guarantee; here every offer can be held until Dec 1 11:50 unless a test
 * says otherwise.
 */
function holdable(o: DuffelOffer, over: Partial<NonNullable<DuffelOffer["payment_requirements"]>> = {}): DuffelOffer {
  return { ...o, payment_requirements: { requires_instant_payment: false, payment_required_by: "2026-12-01T11:50:00Z", price_guarantee_expires_at: null, ...over } };
}

function setup(o: { offers?: (date: string) => DuffelOffer[]; mailOk?: boolean; now?: () => number; kem?: boolean } = {}) {
  const offers = o.offers ?? ((date: string) => offersOn(date).map((x) => holdable(x)));
  const duffel = new FakeDuffel(offers, () => ["2026-12-20", "2026-12-21", "2026-12-22"].flatMap(offers));
  const store: TripStore = memoryTripStore();
  const mail = new Outbox(o.mailOk ?? true);
  let now = NOW_MS;
  const clock = { now: o.now ?? (() => now) };
  const config = readLiveConfig(env());
  let seq = 0;
  const svc = createTripService({
    store,
    duffel,
    duffelToken: config.duffelToken,
    usdPer: config.usdPer,
    clock,
    mailer: mail,
    link: linkSigner("x".repeat(40)),
    kem: o.kem === false ? undefined : KEM,
    searchTimeoutMs: 50,
    newId: () => `trp_${String((seq += 1)).padStart(16, "0")}`,
  });
  return { svc, duffel, store, mail, setNow: (ms: number) => (now = ms) };
}

async function startTrip(svc: TripService, over: { mandate?: Mandate; email?: unknown; passenger?: unknown } = {}) {
  const sealed = (await sealPassenger(PASSENGER, KEM.publicKey)).sealed;
  return svc.start({ mandate: over.mandate ?? defaultMandate(), email: over.email ?? EMAIL, passenger: over.passenger ?? sealed, client: "1.2.3.4", origin: "http://localhost:3000" });
}

async function started(svc: TripService, mandate?: Mandate) {
  const r = await startTrip(svc, { mandate });
  assert.equal(r.ok, true, JSON.stringify(r));
  const id = (r as { id: string }).id;
  await svc.run(id);
  return id;
}

/** The review link's token from the email the agent sent. */
function tokenFrom(mail: Mail): string {
  const m = /\?t=([^\s"&]+)/.exec(mail.text);
  assert.ok(m, "the email has a review link");
  return decodeURIComponent(m[1]);
}

test("the agent searches, holds the best flight it can hold without paying, and emails a review link", async () => {
  const { svc, duffel, mail } = setup();
  const id = await started(svc);

  // One hold order for the pick, for the traveler as the merchant opened them; nothing paid.
  assert.equal(duffel.orders.size, 1);
  const [held] = [...duffel.orders.values()];
  assert.equal(held.offerId, BR196);
  const passengerId = recordedOffers().find((x) => x.id === BR196)!.passengers![0].id;
  assert.deepEqual(held.passengers, [{ id: passengerId, title: "ms", given_name: "MEI", family_name: "CHEN", born_on: "1990-04-02", gender: "f", email: "owner@example.com", phone_number: "+886912345678" }]);
  assert.equal(duffel.payments.length, 0);

  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, "owner@example.com");
  assert.match(mail.sent[0].subject, /Seat held: BR 196 TPE→NRT Dec 20, US\$320\. Approve by Dec 1, 11:50 UTC/);
  assert.match(mail.sent[0].text, /http:\/\/localhost:3000\/trip\/trp_0+1\?t=/);
  assert.match(mail.sent[0].text, /Nothing is paid yet/);

  const v = svc.view(id, tokenFrom(mail.sent[0]))!;
  assert.equal(v.status, "held");
  assert.equal(v.authorized, true);
  assert.equal(v.held?.offer.flightNo, "BR 196");
  assert.equal(v.held?.orderId, held.order.id);
  assert.equal(v.held?.passengerName, "CHEN / MEI");
  // The mandate pays for exactly this flight: one ticket, its day, capped at its price, until the hold lapses.
  assert.deepEqual(v.held?.mandate, { ...defaultMandate(), departFrom: "2026-12-20", departTo: "2026-12-20", maxFareUsd: 320, maxTickets: 1, passengers: 1, expiresAt: "2026-12-01T11:50:00.000Z" });
});

test("without the review token the trip shows progress only: no flight, no order, no traveler", async () => {
  const { svc, mail } = setup();
  const id = await started(svc);
  const good = tokenFrom(mail.sent[0]);
  const other = linkSigner("x".repeat(40)).sign("trp_0000000000000099", Date.parse("2026-12-01T11:50:00Z"));
  for (const token of [undefined, "", "123.abc", good.replace(/.$/, (c) => (c === "A" ? "B" : "A")), other, linkSigner("y".repeat(40)).sign(id, Date.parse("2026-12-01T11:50:00Z"))]) {
    const v = svc.view(id, token)!;
    assert.equal(v.authorized, false, String(token));
    assert.equal(v.held, undefined);
    assert.doesNotMatch(JSON.stringify(v), /CHEN|ord_|owner@example/);
  }
  assert.equal(svc.view(id)!.emailMasked, "o•••@example.com");
});

test("a hold that lapses unapproved makes the trip expired; its link stops working", async () => {
  const s = setup();
  const id = await started(s.svc);
  const token = tokenFrom(s.mail.sent[0]);
  s.setNow(Date.parse("2026-12-01T11:50:00Z"));
  const v = s.svc.view(id, token)!;
  assert.equal(v.status, "expired");
  assert.equal(v.authorized, false);
  assert.equal(v.held, undefined);
});

test("no flight passes the gate: nothing is held, and the email says why", async () => {
  const { svc, duffel, mail } = setup();
  const id = await started(svc, { ...defaultMandate(), maxFareUsd: 50 });
  assert.equal(svc.view(id)!.status, "no_match");
  assert.equal(duffel.orders.size, 0);
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].subject, /No flight held/);
  assert.match(mail.sent[0].text, /fare cap US\$50/);
  assert.doesNotMatch(mail.sent[0].text, /\?t=/);
});

test("offers that must be paid at once are never held: FlyGate never pays before the owner approves", async () => {
  const { svc, duffel, mail } = setup({ offers: (date) => offersOn(date).map((x) => holdable(x, { requires_instant_payment: true })) });
  const id = await started(svc);
  assert.equal(svc.view(id)!.status, "no_match");
  assert.equal(duffel.orders.size, 0);
  assert.match(mail.sent[0].text, /none can be held without paying/);
});

test("a hold that is about to lapse is not offered to the owner", async () => {
  const { svc, duffel } = setup({ offers: (date) => offersOn(date).map((x) => holdable(x, { payment_required_by: "2026-12-01T00:10:00Z" })) });
  const id = await started(svc);
  assert.equal(svc.view(id)!.status, "no_match");
  assert.equal(duffel.orders.size, 0);
});

test("a guaranteed price is held before a cheaper unguaranteed one", async () => {
  const { svc, duffel } = setup({
    offers: (date) => offersOn(date).map((x) => holdable(x, x.id === BR196 ? {} : { price_guarantee_expires_at: "2026-12-01T06:00:00Z" })),
  });
  const id = await started(svc);
  const [held] = [...duffel.orders.values()];
  assert.notEqual(held.offerId, BR196);
  assert.equal(svc.view(id)!.status, "held");
});

test("when Duffel refuses to hold the pick, the agent holds the next one that passed", async () => {
  const { svc, duffel, mail } = setup();
  duffel.refuseHold(BR196);
  const id = await started(svc);
  const v = svc.view(id, tokenFrom(mail.sent[0]))!;
  assert.equal(v.status, "held");
  assert.notEqual(v.held?.offer.id, undefined);
  assert.ok(v.feed.some((f) => /Duffel refused to hold BR 196/.test(f.text)));
});

test("a failed search stops the agent and emails the owner; nothing is held", async () => {
  const { svc, duffel, mail } = setup({ offers: () => { throw new DuffelError("Too many requests", "rate_limit_exceeded"); } });
  const id = await started(svc);
  const v = svc.view(id)!;
  assert.equal(v.status, "failed");
  assert.match(v.error ?? "", /rate_limit_exceeded/);
  assert.equal(duffel.orders.size, 0);
  assert.match(mail.sent[0].subject, /No flight held/);
});

test("without email the trip page shows the review link itself, so the demo can go on", async () => {
  const { svc } = setup({ mailOk: false });
  const id = await started(svc);
  const v = svc.view(id)!;
  assert.equal(v.status, "held");
  assert.equal(v.mail?.sent, false);
  assert.match(v.reviewUrl ?? "", /\/trip\/trp_0+1\?t=/);
  assert.ok(v.feed.some((f) => /Email not sent: RESEND_API_KEY is not set/.test(f.text)));
});

test("start refuses bad input before Duffel is asked: email, traveler, trip", async () => {
  const { svc, duffel } = setup();
  const bad: Array<[Parameters<typeof startTrip>[1], RegExp]> = [
    [{ email: "not-an-email" }, /email address/],
    [{ passenger: { kem: "AAAA", iv: "AAAA", data: "AAAA" } }, /not sealed to this merchant's key/],
    [{ passenger: PASSENGER }, /sealed to the merchant's ML-KEM key/],
    [{ passenger: (await sealPassenger({ ...PASSENGER, phone: "0912345678" }, KEM.publicKey)).sealed }, /international format/],
    [{ passenger: (await sealPassenger({ ...PASSENGER, gender: "" }, KEM.publicKey)).sealed }, /gender/],
    [{ mandate: { ...defaultMandate(), maxTickets: 2 } }, /one ticket/],
    [{ mandate: { ...defaultMandate(), departFrom: "2026-11-20", departTo: "2026-11-21" } }, /in the past/],
  ];
  for (const [over, reason] of bad) {
    const r = await startTrip(svc, over);
    assert.equal(r.ok, false, JSON.stringify(over));
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.match(r.reason, reason);
    }
  }
  assert.equal(duffel.searches.length, 0);
});

test("one running search per email, and at most 5 trips per client an hour", async () => {
  const { svc } = setup();
  assert.equal((await startTrip(svc)).ok, true);
  const again = await startTrip(svc);
  assert.deepEqual(again.ok ? undefined : again.status, 429);
  for (let i = 0; i < 4; i++) assert.equal((await startTrip(svc, { email: `o${i}@example.com` })).ok, true);
  const sixth = await startTrip(svc, { email: "o9@example.com" });
  assert.deepEqual(sixth.ok ? undefined : sixth.status, 429);
});

test("without MERCHANT_MNEMONIC there is no ML-KEM key, and trips don't start", async () => {
  const { svc } = setup({ kem: false });
  assert.equal(svc.kemPublicKey(), undefined);
  const r = await svc.start({ mandate: defaultMandate(), email: EMAIL, passenger: {}, client: "x", origin: "http://x" });
  assert.deepEqual(r.ok ? undefined : r.status, 503);
});

test("the paid order marks its trip paid, with the airline's booking reference", async () => {
  const { svc, duffel, mail } = setup();
  const id = await started(svc);
  const [held] = [...duffel.orders.values()];
  svc.markPaid(held.order.id, "FAKE01");
  const v = svc.view(id, tokenFrom(mail.sent[0]))!;
  assert.equal(v.status, "paid");
  assert.equal(v.bookingReference, "FAKE01");
});

test("POST /api/trips answers at once and runs the agent later; GET /api/trips/[id] needs LIVE_MODE=on", async () => {
  const { svc } = setup();
  const sealed = (await sealPassenger(PASSENGER, KEM.publicKey)).sealed;
  const post = (body: unknown) => new Request("http://localhost:3000/api/trips", { method: "POST", body: JSON.stringify(body) });
  const later: Array<() => Promise<void>> = [];

  assert.equal((await handleStartTrip({}, () => svc, post({}), (t) => later.push(t))).status, 404);
  assert.equal((await handleStartTrip(env(), () => svc, post({ mandate: defaultMandate(), email: "x", passenger: sealed }), (t) => later.push(t))).status, 400);
  const res = await handleStartTrip(env(), () => svc, post({ mandate: defaultMandate(), email: EMAIL, passenger: sealed }), (t) => later.push(t));
  assert.equal(res.status, 200);
  const { id } = (await res.json()) as { id: string };
  assert.equal(svc.view(id)!.status, "searching");
  assert.equal(later.length, 1);
  await later[0]();
  assert.equal(svc.view(id)!.status, "held");

  const get = (path: string) => new Request(`http://localhost:3000${path}`);
  assert.equal(handleGetTrip({}, () => svc, get(`/api/trips/${id}`), id).status, 404);
  assert.equal(handleGetTrip(env(), () => svc, get("/api/trips/trp_nope"), "trp_nope").status, 404);
  const body = await handleGetTrip(env(), () => svc, get(`/api/trips/${id}`), id).text();
  assert.doesNotMatch(body, /CHEN|ord_|passportNo|sealed|kem/i);
});
