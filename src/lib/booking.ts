import type { Booking, BookingStepKey, Offer } from "./types";

/** The one place step titles and their contract calls are named; checkout and ticket read from here. */
export const STEP_META: Record<BookingStepKey, { title: string; actor: "merchant" | "chain" | "agent" | "gate"; msg?: string }> = {
  quote: { title: "Merchant signs the quote", actor: "merchant", msg: "ML-DSA-87" },
  verify: { title: "Contract verifies the signature", actor: "chain", msg: "pqcVerify 0x…0a01" },
  rules: { title: "Gate checks your mandate", actor: "gate" },
  lock: { title: "Your budget pays into escrow", actor: "agent", msg: "FlyGate agent → FlightEscrow.book()" },
  order: { title: "Merchant pays the held order", actor: "merchant", msg: "Duffel POST /air/payments" },
  ticket: { title: "Airline issues the ticket", actor: "merchant", msg: "Duffel booking reference" },
  proof: { title: "Contract verifies the ticket proof", actor: "chain", msg: "FlightEscrow.confirmTicket()" },
  release: { title: "Escrow pays the merchant", actor: "chain", msg: "Released · FlightEscrow.confirmTicket()" },
};

const HAPPY_PATH: BookingStepKey[] = ["quote", "verify", "rules", "lock", "order", "ticket", "proof", "release"];

/**
 * True while book() has locked this booking's price in FlightEscrow and neither its ticket proof
 * nor a refund is known: the QOR and a ticket of the mandate are held there. Starting another
 * trip or booking would lose track of it, so the app sends the owner back to /checkout instead.
 */
export function heldInEscrow(b: Booking | undefined): b is Booking {
  if (!b || b.status === "succeeded" || b.refunded) return false;
  const done = (key: BookingStepKey) => b.steps.some((s) => s.key === key && s.status === "done");
  return done("lock") && !done("proof");
}

export function newBooking(offer: Offer, orderId?: string): Booking {
  return {
    offerId: offer.id,
    ...(orderId ? { orderId } : {}),
    offer,
    priceUsd: offer.priceUsd,
    status: "running",
    steps: HAPPY_PATH.map((key) => ({ key, status: "pending" })),
  };
}
