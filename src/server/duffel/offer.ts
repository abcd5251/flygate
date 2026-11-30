import "server-only";
import type { Cabin, Offer, OfferCabin } from "@/lib/types";
import type { DuffelCabin, DuffelOffer, DuffelOrder } from "./client";

export const DUFFEL_CABIN: Record<Cabin, DuffelCabin> = { economy: "economy", premium: "premium_economy", business: "business" };
const CABIN_OF: Record<string, OfferCabin> = { economy: "economy", premium_economy: "premium", business: "business", first: "first" };

/** Card colors, picked by carrier code so an airline keeps its color across searches. */
const PALETTE = ["#3264ff", "#e5484d", "#0e9384", "#7a5af8", "#dd2590", "#f79009", "#2e90fa", "#12b76a"];

function colorOf(code: string): string {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** "PT15H35M" / "P1DT2H" -> minutes. */
function isoMinutes(d: string): number | undefined {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** Minutes between two local times given with their offsets lost: only right within one zone, so a fallback. */
const minutesBetween = (a: string, b: string) => Math.round((Date.parse(`${b}Z`) - Date.parse(`${a}Z`)) / 60_000);

/**
 * A Duffel offer as FlyGate's Offer (ADR-0004), or undefined when FlyGate can't book it: no rate
 * for its currency, or not a whole one-way fare (partial, several slices). A cabin no mandate
 * allows (First) still maps, so the gate blocks it where the owner can see it.
 * Prices are converted to whole US$ and rounded up, so the gate never sees less than the fare.
 * An offer that doesn't say it is refundable counts as non-refundable.
 */
export function toOffer(o: DuffelOffer, usdPer: Record<string, number>): Offer | undefined {
  const offer = mapFare(o, usdPer);
  if (!offer) return undefined;
  const pay = o.payment_requirements;
  // Holdable: Duffel lets the order wait for payment, and needs no passport data up front.
  if (pay && !pay.requires_instant_payment && pay.payment_required_by && !o.passenger_identity_documents_required) {
    offer.hold = { payBy: pay.payment_required_by, ...(pay.price_guarantee_expires_at ? { priceGuaranteedUntil: pay.price_guarantee_expires_at } : {}) };
  }
  return offer;
}

/**
 * A held Duffel order as FlyGate's Offer, priced at the order's latest total (ADR-0005). `id` is
 * the order id; `expiresAt` is when the hold lapses unpaid.
 */
export function orderOffer(o: DuffelOrder, usdPer: Record<string, number>): Offer | undefined {
  const offer = mapFare({ ...o, expires_at: o.payment_status.payment_required_by ?? "" }, usdPer);
  if (!offer) return undefined;
  const pay = o.payment_status;
  if (pay.awaiting_payment && pay.payment_required_by) {
    offer.hold = { payBy: pay.payment_required_by, ...(pay.price_guarantee_expires_at ? { priceGuaranteedUntil: pay.price_guarantee_expires_at } : {}) };
  }
  return offer;
}

type Fare = Pick<DuffelOffer, "id" | "expires_at" | "total_amount" | "total_currency" | "partial" | "conditions" | "slices">;

function mapFare(o: Fare, usdPer: Record<string, number>): Offer | undefined {
  const rate = usdPer[o.total_currency];
  const slice = o.slices[0];
  const segments = slice?.segments ?? [];
  const first = segments[0];
  const last = segments[segments.length - 1];
  if (o.partial || rate === undefined || !first || !last || o.slices.length !== 1) return undefined;
  const cabin = CABIN_OF[first.passengers[0]?.cabin_class ?? ""];
  if (!cabin) return undefined;
  const cents = Math.round(Number(o.total_amount) * rate * 100);
  if (!Number.isFinite(cents) || cents <= 0) return undefined;
  const checked = first.passengers[0]?.baggages.find((b) => b.type === "checked")?.quantity ?? 0;
  const code = first.marketing_carrier.iata_code;
  return {
    id: o.id,
    carrier: first.marketing_carrier.name,
    carrierCode: code,
    flightNo: `${code} ${first.marketing_carrier_flight_number.replace(/^0+(?=\d)/, "")}`,
    color: colorOf(code),
    date: first.departing_at.slice(0, 10),
    depart: first.departing_at.slice(11, 16),
    arrive: last.arriving_at.slice(11, 16),
    from: first.origin.iata_code,
    ...(first.origin_terminal ? { fromTerminal: `T${first.origin_terminal}` } : {}),
    to: last.destination.iata_code,
    ...(last.destination_terminal ? { toTerminal: `T${last.destination_terminal}` } : {}),
    durationMin: (slice.duration ? isoMinutes(slice.duration) : undefined) ?? minutesBetween(first.departing_at, last.arriving_at),
    stops: segments.length - 1,
    ...(segments.length > 1 ? { via: first.destination.iata_code } : {}),
    cabin,
    refundable: o.conditions.refund_before_departure?.allowed === true,
    baggage: checked === 0 ? "No checked bag" : `${checked} checked bag${checked > 1 ? "s" : ""}`,
    priceUsd: Math.ceil(cents / 100),
    price: { amount: o.total_amount, currency: o.total_currency },
    expiresAt: o.expires_at,
    ...(code === "ZZ" ? { testAirline: true } : {}),
  };
}
