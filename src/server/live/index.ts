import "server-only";
import { createDuffelClient } from "../duffel/client";
import { readLiveConfig } from "./config";
import { createDianaChain } from "./diana";
import { createLiveService, type LiveService } from "./service";

export { handleLiveCheckout, handleLiveMandate, handleLiveOffers, handleLiveStatus } from "./http";

const globalForLive = globalThis as typeof globalThis & { __flygateLive?: LiveService };

/**
 * The process-wide Live service, built from the server environment on first use. Kept on
 * globalThis so dev hot reloads keep its status cache and its idempotency table.
 */
export function getLiveService(): LiveService {
  if (!globalForLive.__flygateLive) {
    const config = readLiveConfig(process.env);
    globalForLive.__flygateLive = createLiveService({
      chain: createDianaChain(config.network, config.mnemonics),
      // Without a token the search refuses before calling Duffel; the client is never used.
      duffel: createDuffelClient(config.duffelToken ?? ""),
      config,
      clock: { now: () => Date.now() },
    });
  }
  return globalForLive.__flygateLive;
}
