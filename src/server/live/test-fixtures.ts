import "server-only";
// Shared by the Live service tests: public test mnemonics and a FakeChain where Live can run.
import { derivePqcCanonical } from "@qorechain/sdk";
import { keccak256, type Hex } from "viem";
import { defaultMandate } from "@/lib/mandate";
import { deriveEvmRole } from "../../../scripts/evm/keys";
import type { DuffelOffer } from "../duffel/client";
import { FakeDuffel } from "../duffel/fake";
import recorded from "../duffel/fixtures/offer-request-tpe-tyo.json";
import type { Env } from "./config";
import { FakeChain } from "./fake-chain";
import { mandateHashOf } from "./mandate";

// Public test mnemonics (BIP-39 vectors / Foundry default). Never real keys. The owner's stands in
// for a QoreX wallet: the server is never given it (env() leaves it out).
export const MNEMONICS = {
  AGENT_MNEMONIC: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
  MERCHANT_MNEMONIC: "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
};
const OWNER_WALLET_MNEMONIC = "test test test test test test test test test test test junk";
export const ESCROW = "0x1111111111111111111111111111111111111111";
export const DEPLOY_BLOCK = BigInt(100);
export const QOR = BigInt(1_000_000);
export const WEI_PER_QOR = BigInt(10) ** BigInt(18);
/** The session key the owner's browser set the default mandate with, and its hash. */
export const SESSION_KEY = `0x${"5e".repeat(32)}` as Hex;
export const CONTROL_HASH = keccak256(SESSION_KEY);
/** A wallet tx hash the owner's QoreX returned. */
export const WALLET_TX = "AB".repeat(32);

export const roles = Promise.all([
  deriveEvmRole("owner", OWNER_WALLET_MNEMONIC),
  deriveEvmRole("agent", MNEMONICS.AGENT_MNEMONIC),
  deriveEvmRole("merchant", MNEMONICS.MERCHANT_MNEMONIC),
]).then(([owner, agent, merchant]) => ({
  /** The owner's QoreX account (qor1) and its EVM view; the owner has no other key here. */
  owner: owner.account,
  agent,
  merchant,
  merchantPqc: derivePqcCanonical(merchant.account.cosmos, MNEMONICS.MERCHANT_MNEMONIC),
}));

export function env(overrides: Env = {}): Env {
  return { LIVE_MODE: "on", ...MNEMONICS, FLIGHT_ESCROW_ADDRESS: ESCROW, FLIGHT_ESCROW_DEPLOY_BLOCK: DEPLOY_BLOCK.toString(), DUFFEL_TEST_TOKEN: "duffel_test_fake", ...overrides };
}

/** The on-chain hash of `mandate` set by the test owner for the agent with SESSION_KEY. */
export async function defaultMandateHash(mandate = defaultMandate()): Promise<Hex> {
  const r = await roles;
  return mandateHashOf({ mandate, owner: r.owner.evm, agent: r.agent.signer.address, controlHash: CONTROL_HASH });
}

/** `mandates` key of the test owner's slot for the agent. */
export async function ownerSlot(): Promise<string> {
  const r = await roles;
  return `${r.owner.evm.toLowerCase()}/${r.agent.signer.address.toLowerCase()}`;
}

/**
 * A diana where everything Live needs is in place, and the test owner already holds the default
 * mandate (set with SESSION_KEY) with a 10 QOR budget.
 */
export async function healthyChain(): Promise<FakeChain> {
  const r = await roles;
  return new FakeChain({
    chainId: 9800,
    code: { [ESCROW]: "0x6080604052" },
    pqc: {
      [r.merchant.account.evm.toLowerCase()]: {
        registered: true,
        algorithmId: 1,
        pubkey: r.merchantPqc.publicKey,
        possessionProven: true,
      },
      // The agent's coin-60 signer sends every server tx.
      [r.agent.signer.address.toLowerCase()]: { registered: true, algorithmId: 1, pubkey: new Uint8Array(2592), possessionProven: true },
    },
    bank: { [r.owner.cosmos]: BigInt(60) * QOR },
    evm: { [r.agent.signer.address.toLowerCase()]: WEI_PER_QOR },
    mandates: {
      [await ownerSlot()]: {
        budgetWei: BigInt(10) * WEI_PER_QOR,
        mandateHash: await defaultMandateHash(),
        maxTickets: 1,
        expiresAt: BigInt(Math.floor(Date.parse(defaultMandate().expiresAt) / 1000)),
      },
    },
  });
}

// ------------------------------------------------------------------ Duffel

/** The tests' clock: 2026-12-01, before the default mandate's window (Dec 20-22). */
export const NOW_MS = Date.parse("2026-12-01T00:00:00Z");
/** When the recorded offers expire in the tests: 30 minutes after NOW_MS. */
export const OFFERS_EXPIRE = "2026-12-01T00:30:00.000Z";

/**
 * A real Duffel test-mode answer for TPE -> TYO, economy, 1 adult, 2026-12-20, trimmed to five
 * offers (recorded 2026-11-30): ZZ to OKO, EVA BR 196 nonstop refundable US$319.50, JAL via NGO
 * (refund unknown), JAL nonstop (refund unknown), ANA from TSA (non-refundable). Expiry moved to
 * OFFERS_EXPIRE so the offers are current at NOW_MS.
 */
export function recordedOffers(): DuffelOffer[] {
  return (structuredClone(recorded.data.offers) as unknown as DuffelOffer[]).map((o) => ({ ...o, expires_at: OFFERS_EXPIRE }));
}

/** EVA Air BR 196, TPE 15:20 -> NRT 19:20 on 2026-12-20, refundable, 319.50 USD. */
export const BR196 = "off_0356XvYB3jeoPHyyquIfvf";

/** The recorded offers moved to `date`: same flights, ids suffixed with the date. */
export function offersOn(date: string): DuffelOffer[] {
  if (date === "2026-12-20") return recordedOffers();
  const days = (Date.parse(date) - Date.parse("2026-12-20")) / 86_400_000;
  const move = (t: string) => new Date(Date.parse(`${t}Z`) + days * 86_400_000).toISOString().slice(0, 19);
  return recordedOffers().map((o) => ({
    ...o,
    id: `${o.id}_${date.replaceAll("-", "")}`,
    slices: o.slices.map((sl) => ({ ...sl, segments: sl.segments.map((g) => ({ ...g, departing_at: move(g.departing_at), arriving_at: move(g.arriving_at) })) })),
  }));
}

/** A Duffel where every day answers with the recorded flights. */
export function fakeDuffel(answer: ConstructorParameters<typeof FakeDuffel>[0] = offersOn): FakeDuffel {
  return new FakeDuffel(answer, () => ["2026-12-20", "2026-12-21", "2026-12-22"].flatMap(offersOn));
}

/** `o` with every segment flown in `cabin` (Duffel's cabin_class). */
export function withCabin(o: DuffelOffer, cabin: string): DuffelOffer {
  return {
    ...o,
    slices: o.slices.map((sl) => ({ ...sl, segments: sl.segments.map((g) => ({ ...g, passengers: g.passengers.map((p) => ({ ...p, cabin_class: cabin })) })) })),
  };
}
