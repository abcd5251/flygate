import type { Mandate, SealedPassenger, TripView } from "./types";

/**
 * Trips (ADR-0005), the browser's side: start the agent with the trip request, an email and the
 * traveler sealed to the merchant's ML-KEM key, then follow it on /trip/[id].
 */

async function errorOf(res: Response): Promise<string> {
  if (res.status === 404) return "Trips are offline (LIVE_MODE is not on)";
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `HTTP ${res.status}`;
}

/** The merchant's ML-KEM-1024 public key (base64). */
export async function merchantKemKey(): Promise<{ ok: true; publicKey: string } | { ok: false; reason: string }> {
  try {
    const res = await fetch("/api/trips/kem", { cache: "no-store" });
    if (!res.ok) return { ok: false, reason: await errorOf(res) };
    return { ok: true, publicKey: ((await res.json()) as { publicKey: string }).publicKey };
  } catch {
    return { ok: false, reason: "FlyGate's server is unreachable" };
  }
}

export async function startTrip(body: { mandate: Mandate; email: string; passenger: SealedPassenger }): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  try {
    const res = await fetch("/api/trips", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    if (!res.ok) return { ok: false, reason: await errorOf(res) };
    return { ok: true, id: ((await res.json()) as { id: string }).id };
  } catch {
    return { ok: false, reason: "FlyGate's server is unreachable" };
  }
}

export async function fetchTrip(id: string, token?: string): Promise<{ ok: true; trip: TripView } | { ok: false; reason: string; gone?: boolean }> {
  try {
    const q = token ? `?t=${encodeURIComponent(token)}` : "";
    const res = await fetch(`/api/trips/${encodeURIComponent(id)}${q}`, { cache: "no-store" });
    if (!res.ok) return { ok: false, reason: await errorOf(res), gone: res.status === 404 };
    return { ok: true, trip: (await res.json()) as TripView };
  } catch {
    return { ok: false, reason: "FlyGate's server is unreachable" };
  }
}
