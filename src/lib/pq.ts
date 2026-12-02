import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import type { PassengerInput, SealedPassenger } from "./types";

/**
 * Post-quantum crypto that runs in the browser (FIPS 203 ML-KEM-1024): the traveler's details
 * are sealed to the merchant's ML-KEM key before they leave the page, and only the merchant's
 * server opens them, to hold the seat with Duffel (ADR-0005). The owner's ML-DSA-87 signature
 * comes from the QoreX wallet; merchant signatures are checked on-chain with pqcVerify.
 */

const enc = new TextEncoder();

export function toHex(bytes: Uint8Array, max?: number) {
  const slice = max ? bytes.slice(0, max) : bytes;
  return Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

/**
 * Seal the traveler to the merchant's ML-KEM-1024 public key (base64): encapsulate a shared
 * secret, then AES-256-GCM the details under it.
 */
export async function sealPassenger(p: PassengerInput, merchantPublicKey: string) {
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(fromB64(merchantPublicKey));
  const key = await crypto.subtle.importKey("raw", sharedSecret as BufferSource, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aes = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(p))));
  const sealed: SealedPassenger = { kem: toB64(cipherText), iv: toB64(iv), data: toB64(aes) };
  return {
    sealed,
    kemCiphertextBytes: cipherText.length,
    aesCiphertextBytes: aes.length,
    preview: toHex(cipherText, 24),
  };
}
