import "server-only";
import { randomBytes } from "node:crypto";
import { checkOffer, rankOffers } from "@/lib/gate";
import { CABIN_LABEL, formatRange, formatShortDate, heldMandate, usd } from "@/lib/mandate";
import type { FeedItem, HeldFlight, Mandate, Offer, PassengerInput, TripView } from "@/lib/types";
import { DuffelError, type DuffelClient, type DuffelOffer, type DuffelPassenger } from "../duffel/client";
import { orderOffer, toOffer } from "../duffel/offer";
import { BadRequest, parseMandate } from "../live/mandate";
import { searchTrip } from "../live/search";
import { errorText, type Clock } from "../live/tx";
import type { MerchantKem } from "./kem";
import { parsePassenger, parseSealed } from "./kem";
import type { LinkSigner } from "./link";
import { buttonMail, type Mailer } from "./mail";
import type { TripRecord, TripStore } from "./store";

/**
 * Trips (ADR-0005): the owner types a trip, an email and the traveler, and signs nothing. The
 * agent searches Duffel in the background, runs every offer through the gate, holds the best one
 * Duffel lets FlyGate hold without paying, and emails the owner a review link. Paying is not
 * here: it takes the owner's wallet signature on /mandate, for exactly the held flight.
 */

/** Only offers whose hold lasts at least this long are held: the owner needs time to approve. */
export const MIN_HOLD_LEFT_MS = 15 * 60_000;
/** Holds tried before the trip fails (Duffel may refuse an offer that sold out meanwhile). */
export const MAX_HOLD_TRIES = 3;
/** Trips one client may start per hour, and all clients together. */
export const CLIENT_TRIPS_PER_HOUR = 5;
export const TRIPS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const TRIP_ID_RE = /^trp_[A-Za-z0-9_-]{16}$/;

export interface TripDeps {
  store: TripStore;
  duffel: DuffelClient;
  duffelToken?: string;
  usdPer: Record<string, number>;
  clock: Clock;
  mailer: Mailer;
  link: LinkSigner;
  /** Undefined when MERCHANT_MNEMONIC is missing: trips can't start. */
  kem?: MerchantKem;
  /** APP_URL; else the origin each trip was started from. */
  appUrl?: string;
  /** Overrides SEARCH_TIMEOUT_MS (tests). */
  searchTimeoutMs?: number;
  newId?: () => string;
}

export interface StartInput {
  mandate: unknown;
  email: unknown;
  passenger: unknown;
  /** The caller's address, for the per-client limit. */
  client: string;
  /** The origin the request came from, for the review link when APP_URL is unset. */
  origin: string;
}

export type StartResult = { ok: true; id: string } | { ok: false; status: number; reason: string };

export interface TripService {
  /** The merchant's ML-KEM-1024 public key (base64) the browser seals the traveler to. */
  kemPublicKey(): string | undefined;
  start(input: StartInput): Promise<StartResult>;
  /** Searches, holds and emails, in the background. Runs once per trip at a time. */
  run(id: string): Promise<void>;
  /** The trip for the browser; the held flight only with a valid review token. */
  view(id: string, token?: string): TripView | undefined;
  /** Runs again the trips a restart interrupted while searching or holding. */
  resume(): void;
  /** The merchant paid the held order: the trip is done. */
  markPaid(orderId: string, bookingReference: string): void;
}

let feedSeq = 0;
function feed(at: number, who: FeedItem["who"], text: string, tone?: FeedItem["tone"]): FeedItem {
  feedSeq += 1;
  return { id: `t${at}_${feedSeq}`, at, who, text, tone };
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 1)}•••@${domain}`;
}

/** "Dec 3, 11:50 UTC" */
export function formatUtc(iso: string): string {
  const d = new Date(iso);
  const month = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return `${month} ${d.getUTCDate()}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

function duffelPassenger(id: string, p: PassengerInput, email: string): DuffelPassenger {
  return {
    id,
    title: p.gender === "f" ? "ms" : "mr",
    given_name: p.givenName,
    family_name: p.surname,
    born_on: p.bornOn,
    gender: p.gender === "f" ? "f" : "m",
    email,
    phone_number: p.phone,
  };
}

const duffelText = (err: unknown) => (err instanceof DuffelError ? `${err.code} · ${err.message}` : errorText(err));

export function createTripService(deps: TripDeps): TripService {
  const { store, duffel, clock, mailer, link, kem } = deps;
  const running = new Set<string>();
  const starts: number[] = [];
  const startsBy = new Map<string, number[]>();
  const newId = deps.newId ?? (() => `trp_${randomBytes(12).toString("base64url")}`);

  function save(t: TripRecord) {
    t.updatedAt = clock.now();
    store.put(t);
  }

  function push(t: TripRecord, who: FeedItem["who"], text: string, tone?: FeedItem["tone"]) {
    t.feed.push(feed(clock.now(), who, text, tone));
    save(t);
  }

  function reviewUrl(t: TripRecord, expMs: number): string {
    return `${t.appUrl}/trip/${t.id}?t=${encodeURIComponent(link.sign(t.id, expMs))}`;
  }

  /** Under the per-client and global hourly limits, counting this start. */
  function allowed(client: string): boolean {
    const now = clock.now();
    const recent = (xs: number[]) => xs.filter((x) => now - x < HOUR_MS);
    const mine = recent(startsBy.get(client) ?? []);
    const all = recent(starts);
    if (mine.length >= CLIENT_TRIPS_PER_HOUR || all.length >= TRIPS_PER_HOUR) return false;
    startsBy.set(client, [...mine, now]);
    starts.splice(0, starts.length, ...all, now);
    return true;
  }

  async function start(input: StartInput): Promise<StartResult> {
    if (!kem) return { ok: false, status: 503, reason: "Trips are offline: MERCHANT_MNEMONIC is not set on the server" };
    if (!deps.duffelToken) return { ok: false, status: 503, reason: "Trips are offline: DUFFEL_TEST_TOKEN is not set on the server" };
    let request: Mandate;
    try {
      request = parseMandate(input.mandate);
    } catch (err) {
      return { ok: false, status: 400, reason: err instanceof BadRequest ? err.message : "mandate is not valid" };
    }
    if (request.passengers !== 1 || request.maxTickets !== 1) return { ok: false, status: 400, reason: "A trip books one ticket for one traveler" };
    const today = new Date(clock.now()).toISOString().slice(0, 10);
    if (request.departFrom < today) return { ok: false, status: 400, reason: "The earliest departure is in the past" };
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (!EMAIL_RE.test(email)) return { ok: false, status: 400, reason: "Enter the email address the agent should write to" };
    const sealed = parseSealed(input.passenger);
    if (!sealed) return { ok: false, status: 400, reason: "passenger must be sealed to the merchant's ML-KEM key" };
    let opened: unknown;
    try {
      opened = await kem.open(sealed);
    } catch {
      return { ok: false, status: 400, reason: "The traveler details were not sealed to this merchant's key; reload the page and try again" };
    }
    const p = parsePassenger(opened, clock.now());
    if (!("passenger" in p)) return { ok: false, status: 400, reason: p.reason };
    // One running search per email, so a mistyped address can't be flooded.
    if (store.list().some((t) => t.email === email && (t.status === "searching" || t.status === "holding"))) {
      return { ok: false, status: 429, reason: "The agent is already searching for this email; wait for its email first" };
    }
    if (!allowed(input.client)) return { ok: false, status: 429, reason: "Too many trips started; try again in an hour" };

    const now = clock.now();
    const t: TripRecord = {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      email,
      client: input.client,
      appUrl: (deps.appUrl ?? input.origin).replace(/\/+$/, ""),
      request,
      passenger: sealed,
      status: "searching",
      feed: [],
    };
    t.feed.push(feed(now, "agent", `Got your trip: ${request.origin.city} → ${request.destination.city}, ${formatRange(request.departFrom, request.departTo)}, ${CABIN_LABEL[request.cabin]}, max ${usd(request.maxFareUsd)}`));
    t.feed.push(feed(now, "agent", `Working in the background. I'll email ${maskEmail(email)} when a seat is held; nothing is paid until you approve.`));
    save(t);
    return { ok: true, id: t.id };
  }

  async function mailNoFlight(t: TripRecord, why: string) {
    const r = await mailer.send(
      buttonMail({
        to: t.email,
        subject: `No flight held: ${t.request.origin.city} → ${t.request.destination.city}`,
        lines: [`The agent searched ${t.request.origin.city} → ${t.request.destination.city}, ${formatRange(t.request.departFrom, t.request.departTo)}, and held nothing.`, why, "Nothing was paid and nothing was signed."],
        button: { label: "See what the agent checked", url: `${t.appUrl}/trip/${t.id}` },
        footer: "You get this email because someone started a FlyGate trip with this address.",
      }),
    );
    t.mail = { ...r, at: clock.now() };
    save(t);
  }

  /** The offer Duffel sells now, as a FlyGate offer with its passenger ids, or why not. */
  async function latestOffer(id: string): Promise<{ offer: Offer; raw: DuffelOffer } | { reason: string }> {
    let raw: DuffelOffer | undefined;
    try {
      raw = await duffel.getOffer(id, AbortSignal.timeout(10_000));
    } catch (err) {
      return { reason: duffelText(err) };
    }
    if (!raw || !(Date.parse(raw.expires_at) > clock.now())) return { reason: "Duffel no longer sells it" };
    const offer = toOffer(raw, deps.usdPer);
    if (!offer) return { reason: `FlyGate can't price it (${raw.total_currency})` };
    return { offer, raw };
  }

  async function run(id: string): Promise<void> {
    if (running.has(id)) return;
    const t = store.get(id);
    if (!t || (t.status !== "searching" && t.status !== "holding")) return;
    running.add(id);
    try {
      await search(t);
    } catch (err) {
      t.status = "failed";
      t.error = `The agent stopped: ${errorText(err)}`;
      push(t, "agent", t.error, "block");
    } finally {
      running.delete(id);
    }
  }

  async function search(t: TripRecord) {
    const m = t.request;
    t.status = "searching";
    push(t, "merchant", `Searching Duffel… ${m.origin.code} → ${m.destination.code}, ${formatRange(m.departFrom, m.departTo)}`);
    const r = await searchTrip({ duffel, duffelToken: deps.duffelToken, usdPer: deps.usdPer, clock, timeoutMs: deps.searchTimeoutMs }, m);
    if (!r.ok) {
      t.status = "failed";
      t.error = `${r.code} · ${r.reason}`;
      push(t, "merchant", `Duffel search failed: ${t.error}`, "block");
      await mailNoFlight(t, "The flight search failed, so the agent stopped. Try again later.");
      return;
    }
    const searched = r.days.filter((d) => d.status === "ok").length;
    push(t, "merchant", `Got ${r.offers.length} offers from Duffel for ${searched} day${searched === 1 ? "" : "s"}`);
    for (const d of r.days.filter((x) => x.status === "failed")) push(t, "merchant", `${formatShortDate(d.date)}: no answer (${d.reason})`, "block");
    const skipped = r.days.filter((d) => d.status === "skipped").length;
    if (skipped) push(t, "agent", `Your window is longer than 7 days: searched the first 7, skipped ${skipped}`);

    const ranked = rankOffers(r.offers, m);
    push(t, "gate", `Checked all ${r.offers.length} offers: fare, refund, cabin, date, route, stops`);
    const examples = ranked.blocked.filter((o, i, all) => all.findIndex((x) => x.flightNo === o.flightNo) === i).slice(0, 3);
    for (const o of examples) push(t, "gate", `Blocked ${o.flightNo} · ${usd(o.priceUsd)}: ${ranked.verdicts[o.id].firstFail?.detail}`, "block");
    push(t, "gate", `${ranked.passed.length} passed, ${ranked.blocked.length} blocked`, "pass");
    if (!ranked.passed.length) {
      t.status = "no_match";
      push(t, "agent", "No flight passed the gate, so the agent holds nothing.", "block");
      await mailNoFlight(t, `None of the ${r.offers.length} offers fit your rules (fare cap ${usd(m.maxFareUsd)}${m.refundableOnly ? ", refundable only" : ""}${m.directOnly ? ", nonstop only" : ""}).`);
      return;
    }
    // Only offers Duffel lets FlyGate hold without paying, with time left to approve. Among them,
    // a guaranteed price first: an unguaranteed one may cost more when the owner approves.
    const now = clock.now();
    const holdable = ranked.passed.filter((o) => o.hold && Date.parse(o.hold.payBy) - now >= MIN_HOLD_LEFT_MS);
    const candidates = [...holdable.filter((o) => o.hold?.priceGuaranteedUntil), ...holdable.filter((o) => !o.hold?.priceGuaranteedUntil)];
    const unholdable = ranked.passed.length - holdable.length;
    if (unholdable) push(t, "agent", `${unholdable} that passed must be paid at once or need passport data up front; the agent only holds seats it can keep without paying`);
    if (!candidates.length) {
      t.status = "no_match";
      push(t, "agent", "None of the flights that passed can be held without paying, so the agent holds nothing.", "block");
      await mailNoFlight(t, `${ranked.passed.length} flight${ranked.passed.length === 1 ? "" : "s"} fit your rules, but none can be held without paying at once. FlyGate never pays before you approve.`);
      return;
    }
    const pick = candidates[0];
    push(t, "agent", `Picked ${pick.flightNo} · ${usd(pick.priceUsd)}. ${pick.id === ranked.pick?.id ? (ranked.reason ?? "") : "Best flight that can be held without paying."}`, "pick");
    await hold(t, candidates.slice(0, MAX_HOLD_TRIES));
  }

  async function hold(t: TripRecord, candidates: Offer[]) {
    t.status = "holding";
    save(t);
    const opened = parsePassenger(await kem!.open(t.passenger), clock.now());
    if (!("passenger" in opened)) throw new Error(opened.reason);
    for (const c of candidates) {
      push(t, "merchant", `Holding ${c.flightNo} with Duffel (no payment)…`);
      const latest = await latestOffer(c.id);
      if (!("offer" in latest)) {
        push(t, "merchant", `${c.flightNo} can't be held: ${latest.reason}`, "block");
        continue;
      }
      const verdict = checkOffer(latest.offer, t.request);
      if (!verdict.ok || !latest.offer.hold) {
        push(t, "gate", `${c.flightNo} changed since the search: ${verdict.firstFail?.detail ?? "it can no longer be held"}`, "block");
        continue;
      }
      const ids = latest.raw.passengers?.map((p) => p.id) ?? [];
      if (ids.length !== 1) {
        push(t, "merchant", `${c.flightNo} can't be held: Duffel lists ${ids.length} passengers for it`, "block");
        continue;
      }
      let order;
      try {
        order = await duffel.createHoldOrder(c.id, [duffelPassenger(ids[0], opened.passenger, t.email)], AbortSignal.timeout(30_000));
      } catch (err) {
        push(t, "merchant", `Duffel refused to hold ${c.flightNo}: ${duffelText(err)}`, "block");
        continue;
      }
      const held = orderOffer(order, deps.usdPer);
      const payBy = order.payment_status.payment_required_by;
      if (!held || !payBy || !checkOffer(held, t.request).ok) {
        // The hold lapses by itself; the owner is never asked to pay for it.
        push(t, "gate", `The held order for ${c.flightNo} no longer fits your rules; the agent lets the hold lapse`, "block");
        continue;
      }
      const flight: HeldFlight = {
        offer: held,
        orderId: order.id,
        payBy,
        ...(order.payment_status.price_guarantee_expires_at ? { priceGuaranteedUntil: order.payment_status.price_guarantee_expires_at } : {}),
        mandate: heldMandate(t.request, held, payBy),
        passengerName: `${opened.passenger.surname} / ${opened.passenger.givenName}`,
      };
      t.held = flight;
      t.status = "held";
      // The feed is public (anyone with the trip id); the order id stays behind the review token.
      push(t, "merchant", `Held ${c.flightNo} · ${usd(held.priceUsd)} with Duffel. Nothing paid; the hold lapses ${formatUtc(payBy)}.`, "pass");
      await mailHeld(t, flight);
      return;
    }
    t.status = "failed";
    t.error = "Duffel would not hold any of the flights that passed";
    push(t, "agent", `${t.error}. Nothing was paid.`, "block");
    await mailNoFlight(t, `${t.error}. Start a new trip to search again.`);
  }

  async function mailHeld(t: TripRecord, f: HeldFlight) {
    const o = f.offer;
    const url = reviewUrl(t, Date.parse(f.payBy));
    const price = f.priceGuaranteedUntil ? `The price is guaranteed until ${formatUtc(f.priceGuaranteedUntil)}.` : "The airline does not guarantee this price; FlyGate checks it again before paying and never pays more than you approve.";
    const r = await mailer.send(
      buttonMail({
        to: t.email,
        subject: `Seat held: ${o.flightNo} ${o.from}→${o.to} ${formatShortDate(o.date)}, ${usd(o.priceUsd)}. Approve by ${formatUtc(f.payBy)}`,
        lines: [
          `The agent held a seat for ${f.passengerName}: ${o.carrier} ${o.flightNo}, ${o.from} ${o.depart} → ${o.to} ${o.arrive} on ${formatShortDate(o.date)}, ${CABIN_LABEL[t.request.cabin]}, ${o.refundable ? "refundable" : "non-refundable"}.`,
          `${usd(o.priceUsd)}. Nothing is paid yet. ${price}`,
          `To buy it, open the link and approve in your QoreX wallet before ${formatUtc(f.payBy)}. If you do nothing, the hold lapses and nothing is spent.`,
        ],
        button: { label: "Review the held flight", url },
        footer: "This link only shows the flight. Paying always takes your own wallet signature, so a forwarded link can't spend anything.",
      }),
    );
    t.mail = { ...r, at: clock.now() };
    if (r.sent) push(t, "agent", `Emailed ${maskEmail(t.email)}: approve before ${formatUtc(f.payBy)}`, "pass");
    else push(t, "agent", `Email not sent: ${r.reason}`, "block");
  }

  function view(id: string, token?: string): TripView | undefined {
    if (!TRIP_ID_RE.test(id)) return undefined;
    const t = store.get(id);
    if (!t) return undefined;
    if (t.status === "held" && t.held && Date.parse(t.held.payBy) <= clock.now()) {
      t.status = "expired";
      push(t, "agent", "The hold lapsed before it was approved. Nothing was paid.", "block");
    }
    const authorized = !!token && link.verify(t.id, token, clock.now());
    // Without email, the trip page shows the link itself so the demo can go on (dev only).
    const devLink = t.mail && !t.mail.sent && t.held && t.status === "held" ? reviewUrl(t, Date.parse(t.held.payBy)) : undefined;
    return {
      id: t.id,
      status: t.status,
      createdAt: t.createdAt,
      request: t.request,
      feed: t.feed,
      emailMasked: maskEmail(t.email),
      authorized,
      ...(t.mail ? { mail: { sent: t.mail.sent, ...(t.mail.reason ? { reason: t.mail.reason } : {}) } } : {}),
      ...(authorized && t.held ? { held: t.held } : {}),
      ...(authorized && t.bookingReference ? { bookingReference: t.bookingReference } : {}),
      ...(t.error ? { error: t.error } : {}),
      ...(devLink ? { reviewUrl: devLink } : {}),
    };
  }

  function resume() {
    for (const t of store.list()) if (t.status === "searching" || t.status === "holding") void run(t.id);
  }

  function markPaid(orderId: string, bookingReference: string) {
    const t = store.list().find((x) => x.held?.orderId === orderId);
    if (!t || t.status === "paid") return;
    t.status = "paid";
    t.bookingReference = bookingReference;
    push(t, "merchant", "Paid the held order after escrow locked your payment. Ticketed.", "pass");
  }

  return { kemPublicKey: () => kem?.publicKey, start, run, view, resume, markPaid };
}
