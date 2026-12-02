import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultMandate } from "@/lib/mandate";
import type { Mandate, OfferSearch } from "@/lib/types";
import { checkOffer } from "@/lib/gate";
import { DuffelError } from "../duffel/client";
import type { FakeDuffel } from "../duffel/fake";
import { readLiveConfig, type Env } from "./config";
import { searchTrip } from "./search";
import { BR196, env, fakeDuffel, NOW_MS, OFFERS_EXPIRE, offersOn, recordedOffers, withCabin } from "./test-fixtures";

/** The trip worker's Duffel search (ADR-0005), as the server runs it. */
function search(duffel: FakeDuffel = fakeDuffel(), mandate: Mandate = defaultMandate(), e: Env = env()): Promise<OfferSearch> {
  const config = readLiveConfig(e);
  return searchTrip({ duffel, duffelToken: config.duffelToken, usdPer: config.usdPer, clock: { now: () => NOW_MS }, timeoutMs: 50 }, mandate);
}

test("the agent searches Duffel once per day of the window, for its cities, cabin and passengers", async () => {
  const mandate: Mandate = { ...defaultMandate(), cabin: "premium", passengers: 2 };
  const duffel = fakeDuffel();
  const r = await search(duffel, mandate);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(
    [...duffel.searches].sort((a, b) => a.date.localeCompare(b.date)),
    ["2026-12-20", "2026-12-21", "2026-12-22"].map((date) => ({ origin: "TPE", destination: "TYO", date, cabin: "premium_economy", adults: 2 })),
  );
});

const ok = (r: OfferSearch) => {
  assert.equal(r.ok, true, JSON.stringify(r));
  return r as Extract<OfferSearch, { ok: true }>;
};
/** Only Dec 20 answers; the other days have no flights. */
const dec20Only = (date: string) => (date === "2026-12-20" ? recordedOffers() : []);

test("Duffel offers come back as FlyGate offers: carrier, times, stops, refund, bags, whole US$ rounded up", async () => {
  const r = ok(await search(fakeDuffel(dec20Only)));
  const byId = new Map(r.offers.map((o) => [o.id, o]));

  assert.deepEqual(byId.get(BR196), {
    id: BR196,
    carrier: "EVA Air",
    carrierCode: "BR",
    flightNo: "BR 196",
    color: byId.get(BR196)!.color,
    date: "2026-12-20",
    depart: "15:20",
    arrive: "19:20",
    from: "TPE",
    to: "NRT",
    durationMin: 180,
    stops: 0,
    cabin: "economy",
    refundable: true,
    baggage: "1 checked bag",
    priceUsd: 320,
    price: { amount: "319.50", currency: "USD" },
    expiresAt: OFFERS_EXPIRE,
    // Duffel lets FlyGate hold it without paying, with no price guarantee (ADR-0005).
    hold: { payBy: "2026-12-01T11:50:07.496524Z" },
  });

  // JAL 8670 via Nagoya, arriving the next morning; Duffel doesn't say whether it refunds.
  const via = r.offers.find((o) => o.flightNo === "JL 8670")!;
  assert.deepEqual([via.stops, via.via, via.to, via.durationMin, via.refundable, via.baggage, via.priceUsd], [1, "NGO", "HND", 935, false, "2 checked bags", 292]);

  // ANA leaves from Songshan and says it does not refund.
  const ana = r.offers.find((o) => o.carrierCode === "NH")!;
  assert.deepEqual([ana.from, ana.refundable, ana.priceUsd], ["TSA", false, 279]);

  // Duffel Airways is Duffel's test airline; it gives terminals.
  const zz = r.offers.find((o) => o.carrierCode === "ZZ")!;
  assert.deepEqual([zz.testAirline, zz.fromTerminal, zz.toTerminal, zz.to, zz.priceUsd], [true, "T2", "T1", "OKO", 100]);

  // Cheapest first; the same airline always gets the same card color.
  assert.deepEqual(r.offers.map((o) => o.priceUsd), [100, 279, 285, 292, 320]);
  const jal = r.offers.filter((o) => o.carrierCode === "JL");
  assert.equal(jal[0].color, jal[1].color);
});

test("prices in other currencies use the rate table, FX_USD_RATES overrides it, and unknown currencies are dropped", async () => {
  const priced = (currency: string, amount: string) => () =>
    recordedOffers().map((o) => (o.id === BR196 ? { ...o, total_currency: currency, total_amount: amount } : o));

  const eur = ok(await search(fakeDuffel(priced("EUR", "300.10"))));
  const br = eur.offers.find((o) => o.id === BR196)!;
  assert.deepEqual([br.priceUsd, br.price], [316, { amount: "300.10", currency: "EUR" }], "300.10 EUR x 1.05 = US$315.11, rounded up");

  const custom = ok(await search(fakeDuffel(priced("EUR", "300.00")), defaultMandate(), env({ FX_USD_RATES: "EUR=1.1" })));
  assert.equal(custom.offers.find((o) => o.id === BR196)!.priceUsd, 330);

  const chf = ok(await search(fakeDuffel(priced("CHF", "300.00"))));
  assert.equal(chf.offers.some((o) => o.id === BR196), false);
  assert.equal(chf.dropped, 3, "one per day searched");
});

test("an offer in another cabin still comes back, so the gate blocks it in view; only offers FlyGate can't book are left out", async () => {
  const answer = () => recordedOffers().map((o) => (o.id === BR196 ? withCabin(o, "first") : o.owner.iata_code === "NH" ? { ...o, partial: true } : o));
  const r = ok(await search(fakeDuffel(answer)));
  const br = r.offers.find((o) => o.id === BR196)!;
  assert.equal(br.cabin, "first");
  assert.deepEqual(checkOffer(br, defaultMandate()).firstFail, { key: "cabin", label: "Cabin", ok: false, detail: "First cabin" });
  assert.equal(r.offers.some((o) => o.carrierCode === "NH"), false, "a partial offer is not a fare FlyGate can book");
  assert.equal(r.dropped, 3, "the partial offer, once per day searched");
});

test("each day reports its lowest fare before gate checks; offers expire with Duffel's earliest expiry", async () => {
  const r = ok(await search(fakeDuffel(dec20Only)));
  assert.deepEqual(r.days, [
    { date: "2026-12-20", status: "ok", lowestUsd: 100 },
    { date: "2026-12-21", status: "ok" },
    { date: "2026-12-22", status: "ok" },
  ]);
  assert.equal(r.expiresAt, Date.parse(OFFERS_EXPIRE));
});

test("a window longer than 7 days searches the first 7 and reports the rest as skipped", async () => {
  const mandate: Mandate = { ...defaultMandate(), departFrom: "2026-12-10", departTo: "2026-12-18" };
  const duffel = fakeDuffel();
  const r = ok(await search(duffel, mandate));
  assert.equal(duffel.searches.length, 7);
  assert.deepEqual(r.days.map((d) => [d.date, d.status]).slice(6), [["2026-12-16", "ok"], ["2026-12-17", "skipped"], ["2026-12-18", "skipped"]]);
});

test("days Duffel refuses or doesn't answer in time are reported; the other days' offers still come back", async () => {
  const duffel = fakeDuffel((date) => (date === "2026-12-21" ? new DuffelError("Field 'departure_date' is invalid", "invalid_date") : date === "2026-12-22" ? "hang" : offersOn(date)));
  const r = ok(await search(duffel));
  assert.deepEqual(r.days.map((d) => [d.date, d.status, d.reason]), [
    ["2026-12-20", "ok", undefined],
    ["2026-12-21", "failed", "invalid_date · Field 'departure_date' is invalid"],
    ["2026-12-22", "failed", "timeout · Duffel did not answer in time"],
  ]);
  assert.equal(r.offers.length, 5);
});

test("when no day could be searched the search fails, and says why", async () => {
  const r = await search(fakeDuffel(() => new DuffelError("Too many requests", "rate_limit_exceeded")));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "duffel error");
  assert.match(r.reason, /rate_limit_exceeded · Too many requests/);
  assert.deepEqual(r.days?.map((d) => d.status), ["failed", "failed", "failed"]);
});

test("without DUFFEL_TEST_TOKEN the search fails without asking Duffel; there are no stand-in offers", async () => {
  const duffel = fakeDuffel();
  const r = await search(duffel, defaultMandate(), env({ DUFFEL_TEST_TOKEN: undefined }));
  assert.deepEqual(r, { ok: false, code: "duffel unavailable", reason: "DUFFEL_TEST_TOKEN is not set on the server" });
  assert.equal(duffel.searches.length, 0);
});
