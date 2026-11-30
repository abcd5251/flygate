import "server-only";
import { join } from "node:path";
import { after } from "next/server";
import { createDuffelClient } from "../duffel/client";
import { readLiveConfig, type Env } from "../live/config";
import { liveEnabled, NO_STORE, notFound, readBody } from "../live/http";
import { merchantKem } from "./kem";
import { linkSecret, linkSigner } from "./link";
import { resendMailer } from "./mail";
import { createTripService, type TripService } from "./service";
import { fileTripStore } from "./store";

/** Local state for the demo: trips and the link secret. Ignored by git. */
export const DATA_DIR = join(process.cwd(), ".data");

const globalForTrips = globalThis as typeof globalThis & { __flygateTrips?: TripService };

/**
 * The process-wide trip service, built from the server environment on first use. It runs the
 * agent inside this server process, so trips need one long-running server (next dev / next
 * start), not serverless. On first use it picks up trips a restart interrupted.
 */
export function getTripService(): TripService {
  if (!globalForTrips.__flygateTrips) {
    const config = readLiveConfig(process.env);
    const svc = createTripService({
      store: fileTripStore(join(DATA_DIR, "trips.json")),
      duffel: createDuffelClient(config.duffelToken ?? ""),
      duffelToken: config.duffelToken,
      usdPer: config.usdPer,
      clock: { now: () => Date.now() },
      mailer: resendMailer(process.env.RESEND_API_KEY?.trim() || undefined, process.env.MAIL_FROM?.trim() || "FlyGate <onboarding@resend.dev>"),
      link: linkSigner(linkSecret(process.env.LINK_SECRET, join(DATA_DIR, "link-secret"))),
      kem: config.mnemonics.merchant ? merchantKem(config.mnemonics.merchant) : undefined,
      appUrl: process.env.APP_URL?.trim() || undefined,
    });
    globalForTrips.__flygateTrips = svc;
    svc.resume();
  }
  return globalForTrips.__flygateTrips;
}

/** Who is calling, for the per-client limit: the first forwarded address, else "local". */
function clientOf(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}

/** GET /api/trips/kem: the merchant's ML-KEM-1024 public key. Public data. */
export function handleTripKem(env: Env, getService: () => TripService): Response {
  if (!liveEnabled(env)) return notFound();
  const publicKey = getService().kemPublicKey();
  if (!publicKey) return Response.json({ error: "MERCHANT_MNEMONIC is not set on the server" }, { status: 503, headers: NO_STORE });
  return Response.json({ publicKey }, { headers: NO_STORE });
}

/**
 * POST /api/trips with `{ mandate, email, passenger }` (the traveler sealed to the merchant's
 * ML-KEM key): starts the agent in the background and answers `{ id }` at once.
 */
export async function handleStartTrip(env: Env, getService: () => TripService, request: Request, runLater: (task: () => Promise<void>) => void = after): Promise<Response> {
  if (!liveEnabled(env)) return notFound();
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const svc = getService();
  const r = await svc.start({ mandate: body.mandate, email: body.email, passenger: body.passenger, client: clientOf(request), origin: new URL(request.url).origin });
  if (!r.ok) return Response.json({ error: r.reason }, { status: r.status, headers: NO_STORE });
  runLater(() => svc.run(r.id));
  return Response.json({ id: r.id }, { headers: NO_STORE });
}

/** GET /api/trips/[id]?t=<token>: the trip; its held flight only with the review link's token. */
export function handleGetTrip(env: Env, getService: () => TripService, request: Request, id: string): Response {
  if (!liveEnabled(env)) return notFound();
  const token = new URL(request.url).searchParams.get("t") ?? undefined;
  const view = getService().view(id, token);
  if (!view) return Response.json({ error: "No such trip" }, { status: 404, headers: NO_STORE });
  return Response.json(view, { headers: NO_STORE });
}
