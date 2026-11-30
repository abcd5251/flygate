import "server-only";
import { createHash } from "node:crypto";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import type { PassengerInput, SealedPassenger } from "@/lib/types";

/**
 * The merchant's ML-KEM-1024 key (FIPS 203): browsers seal the traveler's details to it, and only
 * the merchant's server opens them, when it holds a seat with Duffel. Derived from
 * MERCHANT_MNEMONIC, so it survives restarts and needs no extra secret.
 */
export interface MerchantKem {
  /** Base64 public key, for GET /api/trips/kem. */
  publicKey: string;
  /** Opens a sealed passenger; throws when it was not sealed to this key or was altered. */
  open(sealed: SealedPassenger): Promise<unknown>;
}

const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

export function merchantKem(merchantMnemonic: string): MerchantKem {
  const seed = createHash("sha512").update(`flygate/merchant-ml-kem-1024/v1|${merchantMnemonic}`).digest();
  const keys = ml_kem1024.keygen(new Uint8Array(seed));
  return {
    publicKey: Buffer.from(keys.publicKey).toString("base64"),
    async open(sealed) {
      // decapsulate wipes the secret key it is given: pass a copy.
      const shared = ml_kem1024.decapsulate(fromB64(sealed.kem), keys.secretKey.slice());
      const key = await crypto.subtle.importKey("raw", shared as BufferSource, "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(sealed.iv) as BufferSource }, key, fromB64(sealed.data) as BufferSource);
      return JSON.parse(new TextDecoder().decode(plain)) as unknown;
    },
  };
}

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** A sealed passenger from a request body, checked for shape and size only. */
export function parseSealed(raw: unknown): SealedPassenger | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { kem, iv, data } = raw as Record<string, unknown>;
  const ok = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && B64_RE.test(v);
  return ok(kem, 4096) && ok(iv, 64) && ok(data, 8192) ? { kem, iv, data } : undefined;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE_RE = /^\+[1-9]\d{6,14}$/;
const NAME_RE = /^[A-Za-z][A-Za-z' -]{0,39}$/;

/** The opened passenger, field by field, or why Duffel would refuse it. */
export function parsePassenger(raw: unknown, nowMs: number): { passenger: PassengerInput } | { reason: string } {
  if (typeof raw !== "object" || raw === null) return { reason: "The traveler details could not be read" };
  const r = raw as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
  const p: PassengerInput = {
    surname: str("surname").toUpperCase(),
    givenName: str("givenName").toUpperCase(),
    passportNo: str("passportNo"),
    nationality: str("nationality").toUpperCase(),
    bornOn: str("bornOn"),
    gender: str("gender") === "m" ? "m" : str("gender") === "f" ? "f" : "",
    phone: str("phone").replace(/[\s-]/g, ""),
  };
  if (!NAME_RE.test(p.surname) || !NAME_RE.test(p.givenName)) return { reason: "Surname and given name must be in Latin letters, as in the passport" };
  if (!DATE_RE.test(p.bornOn) || !(Date.parse(`${p.bornOn}T00:00:00Z`) < nowMs)) return { reason: "Date of birth must be a past date" };
  if (!p.gender) return { reason: "Pick a gender, as in the passport" };
  if (!PHONE_RE.test(p.phone)) return { reason: "Phone must be in international format, e.g. +886912345678" };
  return { passenger: p };
}
