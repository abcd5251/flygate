import "server-only";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FeedItem, HeldFlight, Mandate, SealedPassenger, TripStatus } from "@/lib/types";

/** One trip as the server keeps it. The traveler stays sealed; only the merchant's key opens it. */
export interface TripRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  email: string;
  /** Who started it, for the per-address limit. */
  client: string;
  /** Where the review link points (APP_URL, or the origin the trip was started from). */
  appUrl: string;
  request: Mandate;
  passenger: SealedPassenger;
  status: TripStatus;
  feed: FeedItem[];
  held?: HeldFlight;
  mail?: { sent: boolean; reason?: string; at: number };
  bookingReference?: string;
  error?: string;
}

/** Where trips live. A local JSON file for the demo; the same interface could sit on a KV store. */
export interface TripStore {
  get(id: string): TripRecord | undefined;
  list(): TripRecord[];
  put(trip: TripRecord): void;
}

export function memoryTripStore(): TripStore {
  const trips = new Map<string, TripRecord>();
  return {
    get: (id) => (trips.has(id) ? structuredClone(trips.get(id)!) : undefined),
    list: () => [...trips.values()].map((t) => structuredClone(t)),
    put: (t) => void trips.set(t.id, structuredClone(t)),
  };
}

/**
 * Trips in one JSON file. Every write goes to a temp file first and is renamed over the old one,
 * so a crash never leaves half a file. One process only (`next dev` / `next start`).
 */
export function fileTripStore(file: string): TripStore {
  const mem = memoryTripStore();
  if (existsSync(file)) {
    try {
      for (const t of JSON.parse(readFileSync(file, "utf8")) as TripRecord[]) mem.put(t);
    } catch (err) {
      throw new Error(`${file} is not a trips file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  function save() {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(mem.list(), null, 1), { mode: 0o600 });
    renameSync(tmp, file);
  }
  return {
    get: mem.get,
    list: mem.list,
    put(t) {
      mem.put(t);
      save();
    },
  };
}
