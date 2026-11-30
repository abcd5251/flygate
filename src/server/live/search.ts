import "server-only";
import type { Offer, OfferSearch, SearchDay } from "@/lib/types";
import { DuffelError, type DuffelClient } from "../duffel/client";
import { DUFFEL_CABIN, toOffer } from "../duffel/offer";
import type { Hex, ServerChain } from "./chain";
import { mandateRefusal } from "./checkout";
import type { LiveConfig } from "./config";
import type { LiveKeys } from "./keys";
import { controlHashOf, mandateHashOf, parseMandate, parseOwner, parseSessionKey, readMandate, type MandateState } from "./mandate";
import { errorText, type Clock } from "./tx";

/** At most this many days of a mandate window are searched; the rest are reported as skipped. */
export const MAX_SEARCH_DAYS = 7;
/** The whole search gives up on days Duffel has not answered after this long (ms). */
export const SEARCH_TIMEOUT_MS = 25_000;

/** Every YYYY-MM-DD from `from` to `to`, inclusive. */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** POST /api/live/offers body: who searches and under which mandate. The server derives the query (#33). */
export interface SearchInput {
  mandate?: unknown;
  owner?: unknown;
  sessionKey?: unknown;
}

export interface SearchDeps {
  chain: ServerChain;
  duffel: DuffelClient;
  config: LiveConfig;
  clock: Clock;
  liveEscrow(): Promise<{ escrow: Hex } | { code: string; reason: string }>;
  keys(): Promise<LiveKeys>;
  /** Overrides SEARCH_TIMEOUT_MS (tests). */
  timeoutMs?: number;
}

/**
 * The agent's flight search (#33, ADR-0004): only for the browser that set the owner's on-chain
 * mandate (its session key), and only for what that mandate allows.
 */
export function createSearch({ chain, duffel, config, clock, liveEscrow, keys, timeoutMs = SEARCH_TIMEOUT_MS }: SearchDeps) {
  return async function searchOffers(input: SearchInput): Promise<OfferSearch> {
    const mandate = parseMandate(input.mandate);
    const owner = parseOwner(input.owner);
    const controlHash = controlHashOf(parseSessionKey(input.sessionKey));
    const live = await liveEscrow();
    if (!("escrow" in live)) return { ok: false, ...live };
    const agent = (await keys()).roles.agent.signer.address;
    let state: MandateState;
    try {
      state = await readMandate(chain, live.escrow, owner.evm, agent);
    } catch (err) {
      return { ok: false, code: "rpc error", reason: `Could not read the owner's mandate: ${errorText(err)}` };
    }
    const refusal = mandateRefusal(state, mandateHashOf({ mandate, owner: owner.evm, agent, controlHash }), clock.now());
    if (refusal) return { ok: false, ...refusal };
    if (!config.duffelToken) return { ok: false, code: "duffel unavailable", reason: "DUFFEL_TEST_TOKEN is not set on the server" };

    const window = daysBetween(mandate.departFrom, mandate.departTo);
    const searched = window.slice(0, MAX_SEARCH_DAYS);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    const answers = await Promise.allSettled(
      searched.map((date) =>
        duffel.searchOffers(
          { origin: mandate.origin.code, destination: mandate.destination.code, date, cabin: DUFFEL_CABIN[mandate.cabin], adults: mandate.passengers },
          abort.signal,
        ),
      ),
    ).finally(() => clearTimeout(timer));

    const offers: Offer[] = [];
    let dropped = 0;
    const days: SearchDay[] = searched.map((date, i) => {
      const a = answers[i];
      if (a.status === "rejected") {
        const e = a.reason;
        return { date, status: "failed", reason: e instanceof DuffelError ? `${e.code} · ${e.message}` : errorText(e) };
      }
      const mapped = a.value.map((o) => toOffer(o, config.usdPer));
      const ok = mapped.filter((o): o is Offer => !!o);
      dropped += mapped.length - ok.length;
      offers.push(...ok);
      return { date, status: "ok", ...(ok.length ? { lowestUsd: Math.min(...ok.map((o) => o.priceUsd)) } : {}) };
    });
    days.push(...window.slice(MAX_SEARCH_DAYS).map((date): SearchDay => ({ date, status: "skipped" })));

    if (days.every((d) => d.status !== "ok")) {
      const first = days.find((d) => d.status === "failed");
      return { ok: false, code: "duffel error", reason: `Duffel search failed: ${first?.reason ?? "no day searched"}`, days };
    }
    offers.sort((a, b) => a.priceUsd - b.priceUsd);
    const expiries = offers.map((o) => Date.parse(o.expiresAt ?? "")).filter(Number.isFinite);
    return { ok: true, offers, days, dropped, expiresAt: expiries.length ? Math.min(...expiries) : clock.now() + 20 * 60_000 };
  };
}
