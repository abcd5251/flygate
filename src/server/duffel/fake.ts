import "server-only";
import { DuffelError, type DuffelClient, type DuffelOffer, type DuffelSearch } from "./client";

type Answer = DuffelOffer[] | DuffelError | "hang";

/**
 * An in-memory Duffel for tests. Each day answers with `offers(date)`: offers, a DuffelError, or
 * "hang" (never answers; the caller's AbortSignal ends it). getOffer finds any offer a search
 * could return, unless it was marked gone or given a new price.
 */
export class FakeDuffel implements DuffelClient {
  readonly searches: DuffelSearch[] = [];
  readonly gets: string[] = [];
  private readonly gone = new Set<string>();
  private readonly repriced = new Map<string, string>();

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

  async searchOffers(query: DuffelSearch, signal?: AbortSignal): Promise<DuffelOffer[]> {
    this.searches.push(query);
    const a = this.offers(query.date);
    if (a === "hang") {
      return new Promise((_, reject) => {
        const stop = () => reject(new DuffelError("Duffel did not answer in time", "timeout"));
        if (signal?.aborted) stop();
        signal?.addEventListener("abort", stop);
      });
    }
    if (a instanceof DuffelError) throw a;
    return structuredClone(a);
  }

  async getOffer(id: string): Promise<DuffelOffer | undefined> {
    this.gets.push(id);
    if (this.gone.has(id)) return undefined;
    const o = this.known().find((x) => x.id === id);
    if (!o) return undefined;
    const copy = structuredClone(o);
    const price = this.repriced.get(id);
    if (price) copy.total_amount = price;
    return copy;
  }
}
