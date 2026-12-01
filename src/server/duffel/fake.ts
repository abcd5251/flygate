import "server-only";
import { DuffelError, type DuffelClient, type DuffelOffer, type DuffelOrder, type DuffelPassenger, type DuffelSearch } from "./client";

type Answer = DuffelOffer[] | DuffelError | "hang";

/**
 * An in-memory Duffel for tests. Each day answers with `offers(date)`: offers, a DuffelError, or
 * "hang" (never answers; the caller's AbortSignal ends it). getOffer finds any offer a search
 * could return, unless it was marked gone, given a new price, or made to hang.
 */
export class FakeDuffel implements DuffelClient {
  readonly searches: DuffelSearch[] = [];
  readonly gets: string[] = [];
  private readonly gone = new Set<string>();
  private readonly repriced = new Map<string, string>();
  private readonly hanging = new Set<string>();
  /** Hold orders made here, by id, with the passengers they were made for. */
  readonly orders = new Map<string, { order: DuffelOrder; offerId: string; passengers: DuffelPassenger[] }>();
  readonly payments: Array<{ orderId: string; amount: string; currency: string }> = [];
  private readonly refusedHolds = new Map<string, DuffelError>();
  private paymentRefusal: DuffelError | undefined;
  private orderSeq = 0;

  constructor(
    private readonly offers: (date: string) => Answer,
    private readonly known: () => DuffelOffer[] = () => [],
  ) {}

  /** getOffer answers that Duffel no longer sells this offer. */
  expire(id: string) {
    this.gone.add(id);
  }

  /** getOffer answers with a new total_amount, as when the airline's fare moved. */
  reprice(id: string, totalAmount: string) {
    this.repriced.set(id, totalAmount);
  }

  /** getOffer never answers for this offer; the caller's AbortSignal ends it. */
  hang(id: string) {
    this.hanging.add(id);
  }

  /** createHoldOrder refuses this offer with `err`. */
  refuseHold(offerId: string, err = new DuffelError("Offer no longer available", "offer_no_longer_available")) {
    this.refusedHolds.set(offerId, err);
  }

  /** The next payOrder calls fail with `err` (undefined: they succeed again). */
  refusePayments(err: DuffelError | undefined) {
    this.paymentRefusal = err;
  }

  /** The held order's total moves, as when its price guarantee ended and the fare changed. */
  repriceOrder(orderId: string, totalAmount: string) {
    const o = this.orders.get(orderId);
    if (o) o.order.total_amount = totalAmount;
  }

  async createHoldOrder(offerId: string, passengers: DuffelPassenger[]): Promise<DuffelOrder> {
    const refused = this.refusedHolds.get(offerId);
    if (refused) throw refused;
    const o = this.known().find((x) => x.id === offerId);
    if (!o) throw new DuffelError("Offer not found", "not_found");
    if (o.payment_requirements?.requires_instant_payment) throw new DuffelError("This offer requires instant payment", "instant_payment_required");
    this.orderSeq += 1;
    const order: DuffelOrder = {
      id: `ord_fake${String(this.orderSeq).padStart(4, "0")}`,
      booking_reference: `FAKE${String(this.orderSeq).padStart(2, "0")}`,
      total_amount: o.total_amount,
      total_currency: o.total_currency,
      owner: o.owner,
      conditions: o.conditions,
      slices: structuredClone(o.slices),
      payment_status: {
        awaiting_payment: true,
        payment_required_by: o.payment_requirements?.payment_required_by ?? null,
        price_guarantee_expires_at: o.payment_requirements?.price_guarantee_expires_at ?? null,
      },
    };
    this.orders.set(order.id, { order, offerId, passengers: structuredClone(passengers) });
    return structuredClone(order);
  }

  async getOrder(id: string): Promise<DuffelOrder | undefined> {
    const o = this.orders.get(id);
    return o ? structuredClone(o.order) : undefined;
  }

  async payOrder(orderId: string, amount: { amount: string; currency: string }): Promise<void> {
    this.payments.push({ orderId, ...amount });
    if (this.paymentRefusal) throw this.paymentRefusal;
    const o = this.orders.get(orderId);
    if (!o) throw new DuffelError("Order not found", "not_found");
    if (!o.order.payment_status.awaiting_payment) throw new DuffelError("Order already paid", "already_paid");
    if (amount.amount !== o.order.total_amount || amount.currency !== o.order.total_currency) throw new DuffelError("Amount does not match the order total", "price_changed");
    o.order.payment_status = { ...o.order.payment_status, awaiting_payment: false, paid_at: new Date(0).toISOString() };
  }

  async searchOffers(query: DuffelSearch, signal?: AbortSignal): Promise<DuffelOffer[]> {
    this.searches.push(query);
    const a = this.offers(query.date);
    if (a === "hang") return hangUntil(signal);
    if (a instanceof DuffelError) throw a;
    return structuredClone(a);
  }

  async getOffer(id: string, signal?: AbortSignal): Promise<DuffelOffer | undefined> {
    this.gets.push(id);
    if (this.hanging.has(id)) return hangUntil(signal);
    if (this.gone.has(id)) return undefined;
    const o = this.known().find((x) => x.id === id);
    if (!o) return undefined;
    const copy = structuredClone(o);
    const price = this.repriced.get(id);
    if (price) copy.total_amount = price;
    return copy;
  }
}

/** Never resolves; rejects as the real client does once `signal` aborts. */
function hangUntil(signal?: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(new DuffelError("Duffel did not answer in time", "timeout"));
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop);
  });
}
