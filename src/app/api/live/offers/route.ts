import { getLiveService, handleLiveOffers } from "@/server/live";

/** The agent's Duffel search under the owner's on-chain mandate (#33, ADR-0004). */
export async function POST(request: Request) {
  return handleLiveOffers(process.env, getLiveService, request);
}
