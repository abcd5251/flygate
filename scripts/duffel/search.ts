// `pnpm duffel:search [ORIGIN DESTINATION YYYY-MM-DD [cabin]]` - one real Duffel test-mode search
// with your DUFFEL_TEST_TOKEN (env or .env.local), printed the way the agent sees it (#33). Use it
// to check the integration, or to re-record src/server/duffel/fixtures with --save PATH.
// Spends nothing: test mode. The token is never printed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDuffelClient, type DuffelCabin } from "../../src/server/duffel/client";
import { toOffer } from "../../src/server/duffel/offer";
import { DEFAULT_USD_PER } from "../../src/server/live/config";
import { assertNoSecrets } from "../live/probe-lib";

const ROOT = resolve(import.meta.dirname, "../..");

function token(): string {
  const fromEnv = process.env.DUFFEL_TEST_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const path = join(ROOT, ".env.local");
  const line = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/).find((l) => l.startsWith("DUFFEL_TEST_TOKEN=")) : undefined;
  const value = line?.slice("DUFFEL_TEST_TOKEN=".length).trim().replace(/^["']|["']$/g, "");
  if (!value) throw new Error("DUFFEL_TEST_TOKEN is not set (env or .env.local)");
  if (!value.startsWith("duffel_test_")) throw new Error("DUFFEL_TEST_TOKEN is not a test-mode token (duffel_test_…)");
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const saveAt = args.indexOf("--save");
  const savePath = saveAt >= 0 ? args.splice(saveAt, 2)[1] : undefined;
  const [origin = "TPE", destination = "TYO", date = "2026-12-20", cabin = "economy"] = args;
  const secret = token();
  const say = (line: string) => {
    assertNoSecrets(line, [secret]);
    console.log(line);
  };

  const started = Date.now();
  const raw = await createDuffelClient(secret).searchOffers({ origin, destination, date, cabin: cabin as DuffelCabin, adults: 1 });
  say(`${raw.length} offers for ${origin} -> ${destination} on ${date} (${cabin}) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const offers = raw.map((o) => toOffer(o, DEFAULT_USD_PER));
  const dropped = offers.filter((o) => !o).length;
  if (dropped) say(`${dropped} dropped (currency or cabin FlyGate can't price)`);
  for (const o of offers.filter((x) => !!x).sort((a, b) => a.priceUsd - b.priceUsd).slice(0, 15)) {
    say(`  US$${String(o.priceUsd).padStart(5)}  ${o.flightNo.padEnd(8)} ${o.carrier.padEnd(22)} ${o.from}->${o.to} ${o.depart}-${o.arrive} ${o.stops ? `${o.stops} stop via ${o.via}` : "nonstop"}  ${o.refundable ? "refundable" : "non-refundable"}`);
  }
  if (savePath) {
    writeFileSync(resolve(savePath), `${JSON.stringify({ data: { offers: raw } }, null, 1)}\n`);
    say(`saved the raw answer to ${savePath} (trim it before committing)`);
  }
}

main().catch((err) => {
  console.error(`duffel:search failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
