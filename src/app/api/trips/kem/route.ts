import { connection } from "next/server";
import { getTripService, handleTripKem } from "@/server/trips";

/** The merchant's ML-KEM-1024 public key the browser seals the traveler to. */
export async function GET() {
  // Run at request time: the key comes from runtime env vars, never from the build.
  await connection();
  return handleTripKem(process.env, getTripService);
}
