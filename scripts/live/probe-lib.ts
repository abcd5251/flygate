// Pure parts of `pnpm live:probe`: env reading, amounts, verdict rules, the FLOW.md record
// and the #16 comment. Nothing here touches the network, so it is unit-tested offline.
import { existsSync, readFileSync } from "node:fs";
import { NETWORK_DEFAULTS, ROLES, type NetworkSettings, type Role } from "../bootstrap/env";

export type Hex = `0x${string}`;

// ------------------------------------------------------------------ env (read-only)

export const MNEMONIC_KEYS: Record<Role, string> = {
  owner: "OWNER_MNEMONIC",
  agent: "AGENT_MNEMONIC",
  merchant: "MERCHANT_MNEMONIC",
};

export interface ProbeEnv {
  network: NetworkSettings;
  /** Secrets: never print, log or write these. */
  mnemonics: Record<Role, string>;
}

/** KEY=value lines; `#` comments and blank lines skipped; one layer of quotes removed. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    let value = line.slice(eq + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

/**
 * The three mnemonics and the network settings, from the process env first and then the
 * env file's text. Unlike `pnpm bootstrap`, this never generates or writes anything: a
 * missing mnemonic is an error that names the variable (never a value).
 */
export function readProbeEnv(env: Record<string, string | undefined>, fileText = ""): ProbeEnv {
  const file = parseEnvText(fileText);
  const get = (key: string): string | undefined => env[key] || file[key] || undefined;
  const missing = ROLES.map((r) => MNEMONIC_KEYS[r]).filter((k) => !get(k));
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(", ")}. Set them in the server env or .env.local (run \`pnpm bootstrap\`).`);
  }
  const mnemonics = {} as Record<Role, string>;
  for (const role of ROLES) mnemonics[role] = get(MNEMONIC_KEYS[role]) as string;
  return {
    network: {
      chainId: get("QORE_CHAIN_ID") ?? NETWORK_DEFAULTS.QORE_CHAIN_ID,
      rpc: get("QORE_RPC_URL") ?? NETWORK_DEFAULTS.QORE_RPC_URL,
      rest: get("QORE_REST_URL") ?? NETWORK_DEFAULTS.QORE_REST_URL,
      evmRpc: get("QORE_EVM_RPC_URL") ?? NETWORK_DEFAULTS.QORE_EVM_RPC_URL,
      explorer: (get("QORE_EXPLORER_URL") ?? NETWORK_DEFAULTS.QORE_EXPLORER_URL).replace(/\/+$/, ""),
    },
    mnemonics,
  };
}

/** Read-only: the file is only read when it exists. */
export function readProbeEnvFrom(path: string, env: Record<string, string | undefined> = process.env): ProbeEnv {
  return readProbeEnv(env, existsSync(path) ? readFileSync(path, "utf8") : "");
}

/**
 * Throw when `text` contains any secret (a whole mnemonic, any 12+ word run of one, or a
 * private key). Every line the probe prints or writes goes through this first.
 */
export function assertNoSecrets(text: string, secrets: readonly string[]): void {
  const lower = text.toLowerCase();
  for (const secret of secrets) {
    const s = secret.trim().toLowerCase();
    if (!s) continue;
    if (lower.includes(s) || lower.includes(s.replace(/^0x/, ""))) {
      throw new Error("Refusing to output text that contains key material.");
    }
    const words = s.split(/\s+/);
    if (words.length >= 12) {
      for (let i = 0; i + 12 <= words.length; i++) {
        if (lower.includes(words.slice(i, i + 12).join(" "))) {
          throw new Error("Refusing to output text that contains key material.");
        }
      }
    }
  }
}

// ------------------------------------------------------------------ amounts and rules

/** 1 uqor (6 decimals, bank) = 1e12 wei (18 decimals, EVM). */
export const WEI_PER_UQOR = BigInt(1_000_000_000_000);
export const uqorToWei = (uqor: bigint): bigint => uqor * WEI_PER_UQOR;
export const weiToUqorCeil = (wei: bigint): bigint => (wei + WEI_PER_UQOR - BigInt(1)) / WEI_PER_UQOR;

/** `0x<target>/0x<selector>`, lowercase: the form `SpendingRule.allowedEvmCalls` takes. */
export function allowedEvmCall(target: string, selector: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(target)) throw new Error(`Not a 20-byte hex address: ${target}`);
  if (!/^0x[0-9a-fA-F]{8}$/.test(selector)) throw new Error(`Not a 4-byte selector: ${selector}`);
  return `${target.toLowerCase()}/${selector.toLowerCase()}`;
}

// Lives in eth-native.ts so the Live server can open signer windows without this module.
export { feeUqor } from "./eth-native";

export const explorerTxUrl = (explorer: string, hash: string) => `${explorer}/tx/${hash}`;

/** The first lines of an error, for the record. Never includes request bodies. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n").slice(0, 3).join(" ").slice(0, 400);
}

// ------------------------------------------------------------------ results

export type Verdict = "holds" | "fails" | "inconclusive";
export type ItemId = 1 | 2 | 3 | 4 | 5 | 6;

export interface TxRef {
  label: string;
  hash: string;
  lane: "cosmos" | "evm";
}

export interface ItemResult {
  id: ItemId;
  verdict: Verdict;
  /** One-paragraph conclusion. */
  summary: string;
  /** Observations, refusals and error codes, in order. */
  evidence: string[];
  txs: TxRef[];
}

export const ITEM_TITLES: Record<ItemId, string> = {
  1: "msg.sender of MsgExecuteEVM (Linked agent key) is the owner account 0x, and msg.value is paid from the owner account",
  2: "Preconditions for a coin-60 signer to send a plain EVM transaction (PQC registration, Scoped window)",
  3: "allowedEvmCalls with a selector allows the listed function and blocks the others",
  4: "a window governs MsgExecuteEVM",
  5: "explorer recognizes 0x EVM transaction hashes",
  6: "An ML-DSA-87 signature made with the derivePqcCanonical merchant key via the shared escrow module verifies against the on-chain public key",
};

/** Item 1: what ProbeRecorder recorded for one MsgExecuteEVM, and the owner's balance change. */
export function judgeExecuteSender(o: {
  executed: boolean;
  recordedSender?: string;
  recordedValueWei?: bigint;
  ownerAccountEvm: string;
  agentSigner: string;
  sentValueWei: bigint;
  ownerDropWei?: bigint;
}): { verdict: Verdict; summary: string } {
  if (!o.executed || o.recordedSender === undefined) {
    return { verdict: "inconclusive", summary: "MsgExecuteEVM did not execute successfully, so msg.sender could not be read." };
  }
  const sender = o.recordedSender.toLowerCase();
  const valueOk = o.recordedValueWei === o.sentValueWei;
  const paidByOwner = o.ownerDropWei !== undefined && o.ownerDropWei >= o.sentValueWei;
  if (sender === o.ownerAccountEvm.toLowerCase() && valueOk && paidByOwner) {
    return {
      verdict: "holds",
      summary: `msg.sender = owner account ${o.ownerAccountEvm}, msg.value = ${o.sentValueWei} wei, owner account balance dropped by ${o.ownerDropWei} wei.`,
    };
  }
  const who =
    sender === o.agentSigner.toLowerCase() ? `the agent's coin-60 address ${o.agentSigner}` : o.recordedSender;
  return {
    verdict: "fails",
    summary:
      `msg.sender = ${who}` +
      `${valueOk ? "" : `, msg.value = ${o.recordedValueWei} wei (sent ${o.sentValueWei})`}` +
      `${paidByOwner ? "" : `, owner account balance changed by ${o.ownerDropWei ?? "unknown"} wei`}.`,
  };
}

/** What sending one EVM tx from a coin-60 signer ran into, step by step. */
export type SenderStep =
  | { kind: "sent"; hash: string }
  | { kind: "refused"; rejection: string; error: string }
  | { kind: "error"; error: string }
  | { kind: "registered-pqc"; hash: string }
  | { kind: "opened-window"; hash: string };

/** Item 2: the prerequisites a coin-60 signer needed before its EVM tx was admitted. */
export function judgeSenderPrerequisites(signers: { role: string; steps: SenderStep[] }[]): {
  verdict: Verdict;
  summary: string;
} {
  const parts: string[] = [];
  let allSent = true;
  for (const { role, steps } of signers) {
    const sent = steps.some((s) => s.kind === "sent");
    allSent &&= sent;
    const needed: string[] = [];
    if (steps.some((s) => s.kind === "registered-pqc")) needed.push("PQC registration");
    if (steps.some((s) => s.kind === "opened-window")) needed.push("window");
    const refusals = steps
      .filter((s): s is Extract<SenderStep, { kind: "refused" }> => s.kind === "refused")
      .map((s) => s.rejection);
    if (!sent) {
      const last = steps[steps.length - 1];
      parts.push(`${role}: not sent (${last ? describeStep(last) : "no attempt"})`);
    } else if (needed.length === 0) {
      parts.push(`${role}: no preconditions, accepted on the first try`);
    } else {
      parts.push(`${role}: needs ${needed.join(" + ")} (refused in order: ${refusals.join(" → ") || "none"})`);
    }
  }
  return { verdict: allSent ? "holds" : "inconclusive", summary: parts.join("; ") + "." };
}

function describeStep(s: SenderStep): string {
  switch (s.kind) {
    case "sent":
      return `sent ${s.hash}`;
    case "refused":
      return `rejected ${s.rejection}: ${s.error}`;
    case "error":
      return `error: ${s.error}`;
    case "registered-pqc":
      return `registered PQC ${s.hash}`;
    case "opened-window":
      return `opened window ${s.hash}`;
  }
}
export const describeSenderStep = describeStep;

/** Outcome of one MsgExecuteEVM attempt. */
export type ExecOutcome =
  | { kind: "success"; hash: string }
  | { kind: "execution-failed"; hash: string; reason: string }
  | { kind: "refused"; code?: number; codespace?: string; error: string; hash?: string }
  | { kind: "error"; error: string };

export function describeExec(o: ExecOutcome): string {
  switch (o.kind) {
    case "success":
      return `success ${o.hash}`;
    case "execution-failed":
      return `code 0 but execution failed (${o.reason}) ${o.hash}`;
    case "refused":
      return `rejected${o.codespace ? ` ${o.codespace}` : ""}${o.code !== undefined ? ` code ${o.code}` : ""}: ${o.error}`;
    case "error":
      return `error (not resent): ${o.error}`;
  }
}

/** Item 3: allowed() through, blocked() refused, and the recorder's call count agrees. */
export function judgeSelectorRule(o: {
  allowed: ExecOutcome;
  blocked: ExecOutcome;
  callsBefore?: bigint;
  callsAfter?: bigint;
}): { verdict: Verdict; summary: string } {
  if (o.allowed.kind !== "success") {
    return { verdict: "inconclusive", summary: `allowed() itself did not pass (${describeExec(o.allowed)}), so the selector rule cannot be judged.` };
  }
  if (o.blocked.kind === "success") {
    return { verdict: "fails", summary: `blocked() was executed too (${o.blocked.hash}): the selector rule did not block the unlisted function.` };
  }
  if (o.blocked.kind === "error") {
    return { verdict: "inconclusive", summary: `blocked() result is unclear (${o.blocked.error}).` };
  }
  const unchanged = o.callsBefore !== undefined && o.callsAfter === o.callsBefore;
  return {
    verdict: unchanged ? "holds" : "inconclusive",
    summary:
      `allowed() succeeded, blocked() ${describeExec(o.blocked)}` +
      (unchanged ? "; ProbeRecorder.calls did not increase." : `; calls ${o.callsBefore} → ${o.callsAfter}, needs manual confirmation.`),
  };
}

/**
 * Item 4: does an account's window govern MsgExecuteEVM? `withoutWindow` ran with no window
 * open on the owner account; `outsideScope` ran with a window narrowed to a decoy target.
 * "holds" means the window does govern it.
 */
export function judgeWindowGovernsExecute(o: {
  withoutWindow: ExecOutcome;
  outsideScope?: ExecOutcome;
  windowRejection?: string;
}): { verdict: Verdict; summary: string } {
  if (o.withoutWindow.kind === "refused" && o.windowRejection) {
    return {
      verdict: "holds",
      summary: `With no window open on the owner account, MsgExecuteEVM was rejected (${o.windowRejection}): a window governs the authenticator lane.`,
    };
  }
  if (o.withoutWindow.kind !== "success") {
    return { verdict: "inconclusive", summary: `Result with no window open: ${describeExec(o.withoutWindow)}.` };
  }
  if (!o.outsideScope) {
    return { verdict: "fails", summary: "MsgExecuteEVM executed as usual with no window open; no scope was detected." };
  }
  if (o.outsideScope.kind === "success") {
    return {
      verdict: "fails",
      summary: "MsgExecuteEVM executed as usual both with no window and with a window that allows only other addresses: a window does not govern the authenticator lane.",
    };
  }
  return {
    verdict: "inconclusive",
    summary: `Executable with no window, but with a window that allows only other addresses: ${describeExec(o.outsideScope)}. Needs manual judgment.`,
  };
}

/**
 * Item 5: the explorer is a client-rendered app (it picks mainnet/testnet from a cookie), so
 * an HTTP fetch cannot tell "found" from "not found". The person running the probe opens the
 * link and answers; without an answer the item stays inconclusive.
 */
export function judgeExplorer(o: { evmHash?: string; answer?: "y" | "n" }): { verdict: Verdict; summary: string } {
  if (!o.evmHash) return { verdict: "inconclusive", summary: "There was no successful 0x EVM transaction to look up this time." };
  if (o.answer === "y") return { verdict: "holds", summary: `explorer /tx/${o.evmHash} shows this EVM transaction (manually confirmed, switched to Testnet).` };
  if (o.answer === "n") return { verdict: "fails", summary: `explorer /tx/${o.evmHash} cannot find this EVM transaction (manually confirmed, switched to Testnet).` };
  return { verdict: "inconclusive", summary: "No manual confirmation: open the EVM link below (switch to Testnet), then rerun or add the conclusion by hand." };
}

/** Item 6: local verify, precompile verify, and a tampered-signature negative control. */
export function judgePqcVerify(o: {
  pubkeyMatches: boolean;
  local: boolean;
  precompile?: boolean;
  precompileTampered?: boolean;
  error?: string;
}): { verdict: Verdict; summary: string } {
  if (o.error) return { verdict: "inconclusive", summary: `read failed: ${o.error}` };
  const ok = o.pubkeyMatches && o.local && o.precompile === true && o.precompileTampered === false;
  const facts =
    `on-chain public key ${o.pubkeyMatches ? "equals" : "does not equal"} derivePqcCanonical; verifyMessage = ${o.local};` +
    `pqcVerify eth_call = ${o.precompile}; tampered-signature pqcVerify = ${o.precompileTampered}.`;
  return { verdict: ok ? "holds" : "fails", summary: facts };
}

// ------------------------------------------------------------------ the record

export const RECORD_START = "<!-- live:probe:start -->";
export const RECORD_END = "<!-- live:probe:end -->";

const VERDICT_LABEL: Record<Verdict, string> = { holds: "holds", fails: "fails", inconclusive: "inconclusive (see evidence)" };

export interface ProbeRun {
  date: string;
  sdkVersion: string;
  chainId: string;
  explorer: string;
  probeAddress?: string;
  items: ItemResult[];
}

/** The Markdown that goes between the record markers in docs/FLOW.md. */
export function renderRecord(run: ProbeRun): string {
  const lines: string[] = [];
  lines.push(`**live:probe (${run.date}, \`@qorechain/sdk@${run.sdkVersion}\`, ${run.chainId})**`);
  lines.push("");
  if (run.probeAddress) lines.push(`Probe contract ProbeRecorder: \`${run.probeAddress}\``, "");
  lines.push("| # | Item | Verdict | Summary |", "|---|---|---|---|");
  for (const it of [...run.items].sort((a, b) => a.id - b.id)) {
    lines.push(`| ${it.id} | ${ITEM_TITLES[it.id]} | ${VERDICT_LABEL[it.verdict]} | ${cell(it.summary)} |`);
  }
  for (const it of [...run.items].sort((a, b) => a.id - b.id)) {
    lines.push("", `${it.id}. ${ITEM_TITLES[it.id]}: **${VERDICT_LABEL[it.verdict]}**`);
    for (const e of it.evidence) lines.push(`   - ${e}`);
    for (const t of it.txs) {
      lines.push(`   - ${t.label} (${t.lane === "evm" ? "EVM 0x" : "Cosmos"}): [\`${t.hash}\`](${explorerTxUrl(run.explorer, t.hash)})`);
    }
  }
  return lines.join("\n");
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Replace what is between the markers (exclusive), or fail when they are missing. */
export function replaceRecord(doc: string, record: string): string {
  const start = doc.indexOf(RECORD_START);
  const end = doc.indexOf(RECORD_END);
  if (start < 0 || end < start) throw new Error(`docs/FLOW.md has no ${RECORD_START} … ${RECORD_END} block`);
  return doc.slice(0, start + RECORD_START.length) + "\n" + record + "\n" + doc.slice(end);
}

// ------------------------------------------------------------------ decisions affected

export interface DecisionImpact {
  decisions: string[];
  finding: string;
  proposal: string;
}

/** Which decisions a run overturns or amends, and what to do instead. */
export function decisionImpacts(items: ItemResult[]): DecisionImpact[] {
  const v = (id: ItemId) => items.find((i) => i.id === id)?.verdict;
  const out: DecisionImpact[] = [];
  if (v(1) === "fails") {
    out.push({
      decisions: ["D-09", "D-10", "ADR-0002"],
      finding: "The msg.sender / payer of MsgExecuteEVM is not the owner account 0x.",
      proposal: "book() falls back to the EOA lane (the agent's coin-60 EOA calls directly, lane = \"eoa\", labelled \"agent EOA\" on screen); the agent parameter of setMandate is set to the agent signer.",
    });
  }
  const two = items.find((i) => i.id === 2);
  if (two?.verdict === "holds" && /needs .*(PQC registration|window)/.test(two.summary)) {
    out.push({
      decisions: ["D-10", "D-12", "D-19", "D-27"],
      finding: `A coin-60 signer needs preconditions before sending an EVM transaction: ${two.summary}`,
      proposal:
        "The owner's and the agent's coin-60 signers first register ML-DSA-87 via eth_secp256k1 (the pqc key of deriveUnifiedAccount); each opens a window before sending setMandate / confirmTicket / cancel; /api/live/status also checks the PQC and window of both signers.",
    });
  }
  if (v(3) === "fails") {
    out.push({
      decisions: ["D-13"],
      finding: "The selector form of allowedEvmCalls did not block the unlisted function.",
      proposal: "setMandate / revokeMandate cannot be protected by a selector rule: switch to the EOA lane, or change the contract so setMandate rejects the owner account 0x as msg.sender (in scope of #7, to be discussed separately).",
    });
  }
  if (v(4) === "fails") {
    out.push({
      decisions: ["D-12"],
      finding: "A window does not govern MsgExecuteEVM.",
      proposal: "Still open a window as required, but rewrite the /mandate rules table entry \"Scoped window · allowedTargets / maxTxs\" to what it actually governs (the owner account's own EVM transactions), and do not claim it blocks the agent (spec user story 13).",
    });
  }
  if (v(5) === "fails") {
    out.push({
      decisions: ["D-23"],
      finding: "The explorer does not recognize 0x EVM transaction hashes.",
      proposal: "The explorer links for plain EVM transactions (setMandate, confirmTicket, cancel) use the hash of the Cosmos transaction that contains them.",
    });
  }
  if (v(6) === "fails") {
    out.push({
      decisions: ["D-32"],
      finding: "The merchant signature did not verify against the on-chain public key.",
      proposal: "First check whether the key registered by bootstrap is derivePqcCanonical(merchantQor1, MERCHANT_MNEMONIC), then check the message prefix of the escrow encoding module; Live is unusable until fixed.",
    });
  }
  return out;
}

/** The comment body for #16, or undefined when nothing is overturned. */
export function renderIssueComment(run: ProbeRun): string | undefined {
  const impacts = decisionImpacts(run.items);
  if (impacts.length === 0) return undefined;
  const lines = [
    `## Decisions overturned / corrected by the diana probe results (live:probe ${run.date})`,
    "",
    "When the probe results disagree with the spec, the probe wins. See `docs/FLOW.md` \"diana testnet measurement log\" for the full record.",
    "",
  ];
  for (const i of impacts) {
    lines.push(`- **${i.decisions.join(", ")}**: ${i.finding}`, `  - Proposal: ${i.proposal}`);
  }
  lines.push("", "Follow-up tickets and /revise-decision are updated accordingly.");
  return lines.join("\n");
}
