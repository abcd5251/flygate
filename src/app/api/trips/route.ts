import { getTripService, handleStartTrip } from "@/server/trips";

/** Starts the agent for a trip; it searches, holds and emails in the background (ADR-0005). */
export async function POST(request: Request) {
  return handleStartTrip(process.env, getTripService, request);
}
