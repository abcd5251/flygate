import "server-only";

/**
 * Duffel's flights API, test mode (ADR-0004): the agent's source of offers. Only the two calls
 * FlyGate makes, over plain fetch. The token is a server secret (DUFFEL_TEST_TOKEN): never log or
 * return it.
 */

export const DUFFEL_API = "https://api.duffel.com";
export const DUFFEL_VERSION = "v2";
/** How long Duffel waits for each airline before answering with what it has (ms). */
export const SUPPLIER_TIMEOUT_MS = 10_000;

export type DuffelCabin = "economy" | "premium_economy" | "business" | "first";

/** One one-way search: one day, adults only. Places are IATA city or airport codes. */
export interface DuffelSearch {
  origin: string;
  destination: string;
  /** YYYY-MM-DD */
  date: string;
  cabin: DuffelCabin;
  adults: number;
}

/** The parts of a Duffel offer FlyGate reads. */
export interface DuffelOffer {
  id: string;
  expires_at: string;
  total_amount: string;
  total_currency: string;
  partial?: boolean;
  owner: { iata_code: string; name: string };
  conditions: { refund_before_departure?: { allowed: boolean | null } | null };
  slices: Array<{
    duration: string | null;
    segments: Array<{
      departing_at: string;
      arriving_at: string;
      origin: { iata_code: string };
      destination: { iata_code: string };
      origin_terminal: string | null;
      destination_terminal: string | null;
      marketing_carrier: { iata_code: string; name: string };
      marketing_carrier_flight_number: string;
      passengers: Array<{ cabin_class: string; baggages: Array<{ type: string; quantity: number }> }>;
    }>;
  }>;
}

export interface DuffelClient {
  /** Offers for one search. Throws DuffelError when Duffel refuses or cannot be reached. */
  searchOffers(query: DuffelSearch, signal?: AbortSignal): Promise<DuffelOffer[]>;
  /** The offer with its latest price, or undefined when Duffel no longer has it. */
  getOffer(id: string, signal?: AbortSignal): Promise<DuffelOffer | undefined>;
}

export class DuffelError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

type DuffelErrorBody = { errors?: Array<{ code?: string; message?: string }> };

export function createDuffelClient(token: string, fetcher: typeof fetch = fetch): DuffelClient {
  async function call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetcher(`${DUFFEL_API}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          "duffel-version": DUFFEL_VERSION,
          accept: "application/json",
          "accept-encoding": "gzip",
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
        cache: "no-store",
      });
    } catch (err) {
      if (init.signal?.aborted) throw new DuffelError("Duffel did not answer in time", "timeout");
      throw new DuffelError(`Duffel unreachable: ${err instanceof Error ? err.message : String(err)}`, "unreachable");
    }
  }

  async function failure(res: Response): Promise<DuffelError> {
    const body = (await res.json().catch(() => ({}))) as DuffelErrorBody;
    const e = body.errors?.[0];
    return new DuffelError(e?.message ?? `Duffel answered HTTP ${res.status}`, e?.code ?? `http ${res.status}`);
  }

  return {
    async searchOffers(q, signal) {
      const body = {
        data: {
          slices: [{ origin: q.origin, destination: q.destination, departure_date: q.date }],
          passengers: Array.from({ length: q.adults }, () => ({ type: "adult" })),
          cabin_class: q.cabin,
        },
      };
      const res = await call(`/air/offer_requests?return_offers=true&supplier_timeout=${SUPPLIER_TIMEOUT_MS}`, { method: "POST", body: JSON.stringify(body), signal });
      if (!res.ok) throw await failure(res);
      return ((await res.json()) as { data: { offers: DuffelOffer[] } }).data.offers;
    },
    async getOffer(id, signal) {
      const res = await call(`/air/offers/${encodeURIComponent(id)}`, { method: "GET", signal });
      if (res.status === 404) return undefined;
      if (!res.ok) {
        const err = await failure(res);
        if (err.code === "offer_no_longer_available" || err.code === "not_found") return undefined;
        throw err;
      }
      return ((await res.json()) as { data: DuffelOffer }).data;
    },
  };
}
