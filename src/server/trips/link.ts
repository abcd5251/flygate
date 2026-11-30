import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The review link's token: `<exp>.<HMAC-SHA256(secret, tripId|exp)>`. It lets whoever holds the
 * owner's email see the held flight until `exp` (unix seconds, the hold's deadline). It can't
 * spend anything: paying takes the owner's wallet signature (ADR-0005).
 */
export interface LinkSigner {
  sign(tripId: string, expMs: number): string;
  verify(tripId: string, token: string, nowMs: number): boolean;
}

const b64url = (b: Buffer) => b.toString("base64url");

export function linkSigner(secret: string): LinkSigner {
  const mac = (tripId: string, exp: number) => createHmac("sha256", secret).update(`flygate-review/v1|${tripId}|${exp}`).digest();
  return {
    sign(tripId, expMs) {
      const exp = Math.floor(expMs / 1000);
      return `${exp}.${b64url(mac(tripId, exp))}`;
    },
    verify(tripId, token, nowMs) {
      const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
      if (!m) return false;
      const exp = Number(m[1]);
      if (exp * 1000 <= nowMs) return false;
      const given = Buffer.from(m[2], "base64url");
      const want = mac(tripId, exp);
      return given.length === want.length && timingSafeEqual(given, want);
    },
  };
}

/**
 * LINK_SECRET when set; else a random secret kept in `file` (created on first use), so links in
 * emails already sent keep working after a restart.
 */
export function linkSecret(env: string | undefined, file: string): string {
  if (env && env.trim().length >= 32) return env.trim();
  if (existsSync(file)) {
    const saved = readFileSync(file, "utf8").trim();
    if (saved.length >= 32) return saved;
  }
  const fresh = randomBytes(32).toString("hex");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, fresh, { mode: 0o600 });
  return fresh;
}
