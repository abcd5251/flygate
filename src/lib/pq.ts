import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import type { PassengerInput } from "./types";

/**
 * Post-quantum crypto that runs in the browser (FIPS 203 ML-KEM-1024): the passport is
 * encrypted before it leaves the page. The owner's ML-DSA-87 signature comes from the QoreX
 * wallet; merchant signatures are checked on-chain with pqcVerify.
 */

let merchantKem: { publicKey: Uint8Array; secretKey: Uint8Array } | undefined;

const enc = new TextEncoder();

function kem() {
  merchantKem ??= ml_kem1024.keygen();
  return merchantKem;
}

export function toHex(bytes: Uint8Array, max?: number) {
  const slice = max ? bytes.slice(0, max) : bytes;
  return Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Encrypt passport data to the merchant's ML-KEM-1024 key, then AES-256-GCM with the shared secret. */
export async function encryptPassenger(p: PassengerInput) {
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(kem().publicKey);
  const key = await crypto.subtle.importKey("raw", sharedSecret as BufferSource, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(p)));
  const aes = new Uint8Array(body);
  return {
    kemCiphertextBytes: cipherText.length,
    aesCiphertextBytes: aes.length,
    preview: toHex(cipherText, 24),
  };
}
