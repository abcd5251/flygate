"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ExternalLink, Lock, RotateCcw, ShieldX, X } from "lucide-react";
import { AirlineBadge } from "@/components/FlightCard";
import { EmptyState, FlowBand } from "@/components/FlowBand";
import { Card, cx, GhostButton, HashText, Pill, PrimaryButton, SourceTag, Spinner } from "@/components/ui";
import { newBooking, STEP_META } from "@/lib/booking";
import { explorerAddressUrl, fakeHash, fakePnr, liveChain, shortAddr, type ChainStatus } from "@/lib/chain";
import { checkOffer, rankOffers } from "@/lib/gate";
import { formatDateLong, usd } from "@/lib/mandate";
import { OFFERS, formatDuration } from "@/lib/offers";
import { liveSession, useApp } from "@/lib/store";
import type { Booking, BookingStep, BookingStepKey, ChainTx } from "@/lib/types";

const ACTOR_LABEL = { merchant: "Merchant", chain: "Chain", agent: "Agent", gate: "Gate" } as const;
const ACTOR_TONE = { merchant: "muted", chain: "pq", agent: "brand", gate: "pass" } as const;
const REAL_CRYPTO: BookingStepKey[] = ["quote", "verify", "proof"];
/** Live steps that broadcast: after a reload they are looked up on-chain, never just resent (D-28). */
const RECOVERABLE: BookingStepKey[] = ["lock", "proof", "refund"];

/**
 * A failed step that stops the run. The order step's Duffel failure is the Booking fails
 * scenario, not a failure of the run: the refund step follows it.
 */
const stopsRun = (st: BookingStep) => st.status === "failed" && st.key !== "order";

/** The step fields that come from a chain tx: its hash, where it came from and its explorer link. */
function txStep(tx: ChainTx): Pick<BookingStep, "hash" | "source" | "explorerUrl"> {
  return { hash: tx.hash, source: tx.source, explorerUrl: tx.explorerUrl };
}

/**
 * A live tx that failed or was refused: the step fails with the chain's error code and no hash,
 * so it never shows "Live tx" (D-20).
 */
function failedTx(tx: ChainTx): Partial<BookingStep> {
  return { status: "failed", detail: `${tx.code ?? "failed"}${tx.reason ? ` · ${tx.reason}` : ""}`, hash: undefined, source: tx.source, at: Date.now() };
}

export default function CheckoutPage() {
  const router = useRouter();
  const { state, ready, update, wait, latest, addTx } = useApp();
  const booking = state.booking;
  const offer = OFFERS.find((o) => o.id === booking?.offerId);
  const releaseRef = useRef<ChainTx | null>(null);
  const [stay, setStay] = useState(false);
  /** Bumped by "Try again" so the runner starts over from the failed step. */
  const [attempt, setAttempt] = useState(0);
  const [live, setLive] = useState<ChainStatus | undefined>();
  const liveRef = useRef<ChainStatus | undefined>(undefined);
  const escrowAddr = live?.escrow;

  // The deployed FlightEscrow address for the sidebar (public data only).
  useEffect(() => {
    let cancelled = false;
    liveChain.status().then((st) => {
      liveRef.current = st;
      if (!cancelled) setLive(st);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function patchBooking(fn: (b: Booking) => Booking) {
    update((s) => (s.booking ? { ...s, booking: fn(s.booking) } : s));
  }
  function setStep(key: BookingStepKey, patch: Partial<BookingStep>) {
    patchBooking((b) => ({ ...b, steps: b.steps.map((st) => (st.key === key ? { ...st, ...patch } : st)) }));
  }

  useEffect(() => {
    if (!ready || !booking || booking.status !== "running" || !offer) return;
    let cancelled = false;
    const chain = liveChain;

    function quoteInput() {
      const s = latest();
      return { offerId: offer!.id, scenario: s.booking!.scenario, mandate: s.draft, mandateHash: s.signed?.hash, session: liveSession(s) };
    }

    /** The refund step is done: the booking ends refunded and the budget gives the fare back. */
    function refunded(amount: number, patch: Partial<BookingStep>) {
      update((st) => ({
        ...st,
        spentUsd: Math.max(0, st.spentUsd - amount),
        refundedUsd: st.refundedUsd + amount,
        booking: st.booking
          ? { ...st.booking, status: "refunded", steps: st.booking.steps.map((x) => (x.key === "refund" ? { ...x, ...patch } : x)) }
          : st.booking,
      }));
    }

    /**
     * After a reload, a Live step left "running" may already be on-chain: ask diana where the
     * booking stands (Booked / Released / Refunded events) instead of sending it again (D-28).
     * `undefined` runs the step as usual; the server's idempotency table answers a repeat of a
     * tx it already sent without broadcasting it again.
     */
    async function recover(key: BookingStepKey): Promise<"next" | "stop" | undefined> {
      const s = latest();
      const b = s.booking!;
      if (!b.bookingId || !RECOVERABLE.includes(key)) return undefined;
      const r = await chain.bookingState({ bookingId: b.bookingId });
      if (cancelled) return "stop";
      if (!r.ok) {
        setStep(key, { status: "failed", detail: `${r.code} · ${r.reason} · checked after a reload; nothing was sent again`, source: "live", at: Date.now() });
        return "stop";
      }
      const found = (label: string, msg: string, ref: { hash: string; explorerUrl: string }): ChainTx => ({
        id: `live_${Date.now()}_${key}`,
        label,
        msg,
        hash: ref.hash,
        kind: key === "lock" ? "agent" : "merchant",
        ok: true,
        at: Date.now(),
        source: "live",
        explorerUrl: ref.explorerUrl,
        lane: "evm",
      });
      if (key === "lock" && r.booked) {
        const amount = b.quotedPriceUsd ?? b.priceUsd;
        addTx(found(`Escrow ${usd(amount)}`, "FlightEscrow.book()", r.booked));
        update((st) => ({ ...st, spentUsd: st.spentUsd + amount }));
        const escrow = liveRef.current?.escrow ?? "FlightEscrow";
        setStep(key, { status: "done", detail: `${b.priceQor ?? "?"} QOR → ${shortAddr(escrow, 8, 4)} · found on-chain after a reload (Booked event)`, hash: r.booked.hash, explorerUrl: r.booked.explorerUrl, source: "live", at: Date.now() });
        return "next";
      }
      if (key === "proof" && r.state === "Released" && r.released) {
        addTx(found("Ticket proof on-chain", "FlightEscrow.confirmTicket()", r.released));
        setStep(key, {
          status: "done",
          detail: "Verified on-chain by confirmTicket() · found after a reload (Released event)",
          actor: "merchant",
          msg: "FlightEscrow.confirmTicket()",
          hash: r.released.hash,
          explorerUrl: r.released.explorerUrl,
          source: "live",
          at: Date.now(),
        });
        return "next";
      }
      if (key === "refund" && r.state === "Refunded" && r.refunded) {
        const amount = b.quotedPriceUsd ?? b.priceUsd;
        addTx(found(`Refund ${usd(amount)}`, "Refunded · FlightEscrow.cancel()", r.refunded));
        const detail = `${b.priceQor ?? "?"} QOR back to your refund address · found on-chain after a reload (Refunded event)`;
        refunded(amount, { status: "done", detail, actor: "merchant", msg: "Refunded · FlightEscrow.cancel()", hash: r.refunded.hash, explorerUrl: r.refunded.explorerUrl, source: "live", at: Date.now() });
        return "stop";
      }
      if (key === "proof" && r.state === "Refunded") {
        setStep(key, { status: "failed", detail: "Booking already refunded on-chain (Refunded event); nothing was sent", actor: "merchant", source: "live", at: Date.now() });
        return "stop";
      }
      return undefined;
    }

    async function run(key: BookingStepKey): Promise<"next" | "stop"> {
      const s = latest();
      const b = s.booking!;
      const m = s.draft;
      setStep(key, { status: "running" });
      // The minimum animation time; a Live step then also waits for the chain (D-30).
      await wait(key === "order" ? 1500 : key === "refund" ? 1200 : 1000);
      if (cancelled) return "stop";

      switch (key) {
        case "quote": {
          const q = await chain.signQuote(quoteInput());
          if (cancelled) return "stop";
          if (!q.ok) {
            setStep(key, { status: "failed", detail: `${q.code} · ${q.reason}`, at: Date.now() });
            return "stop";
          }
          patchBooking((bk) => ({ ...bk, quotedPriceUsd: q.priceUsd, quoteSigPreview: q.sigPreview, quoteId: q.quoteId, bookingId: q.bookingId, priceQor: q.priceQor }));
          const onChain = q.priceQor ? ` (≈ ${q.priceQor} QOR on diana)` : "";
          setStep(key, { status: "done", detail: `Quote ${usd(q.priceUsd)}${onChain} · signature ${q.sigBytes.toLocaleString()} bytes`, at: Date.now() });
          return "next";
        }
        case "verify": {
          const v = await chain.verifyQuote({ ...quoteInput(), quoteId: latest().booking?.quoteId });
          if (cancelled) return "stop";
          setStep(key, { status: v.ok ? "done" : "failed", detail: v.code && !v.ok ? `${v.code} · ${v.detail}` : v.detail, source: v.source === "live" ? "live" : undefined, readResult: v.readResult, at: Date.now() });
          return v.ok ? "next" : "stop";
        }
        case "rules": {
          const price = b.quotedPriceUsd ?? offer!.priceUsd;
          const v = checkOffer(offer!, m, price);
          if (!v.ok) {
            const stopped = `${v.firstFail?.detail}. The agent stopped before paying.`;
            // Still running while the contract check runs: a failed step on a running booking
            // would show the "Live step failed" callout for this expected refusal.
            setStep(key, { detail: stopped });
            const cap = await chain.checkFareCap({ offerId: offer!.id, priceUsd: price, maxFareUsd: m.maxFareUsd, bookingId: b.bookingId });
            if (cancelled) return "stop";
            if (cap.tx) addTx(cap.tx);
            // Live: the contract's own refusal, read with eth_call; no tx, no hash (D-17).
            const onChain = cap.source === "live" ? (cap.readResult ?? `On-chain check failed: ${cap.code ?? "error"} · ${cap.detail ?? ""}`) : undefined;
            setStep(key, {
              status: "failed",
              detail: onChain ? `${stopped} ${onChain}` : stopped,
              ...(cap.source === "live" ? { source: "live" as const, readResult: cap.readResult } : {}),
              at: Date.now(),
            });
            update((st) => ({ ...st, booking: st.booking ? { ...st.booking, status: "blocked" } : st.booking }));
            return "stop";
          }
          setStep(key, { status: "done", detail: v.checks.map((c) => c.detail).join(" · "), at: Date.now() });
          return "next";
        }
        case "lock": {
          const tx = await chain.lockFunds({ offerId: offer!.id, amountUsd: b.quotedPriceUsd ?? b.priceUsd, bookingId: b.bookingId, session: liveSession(latest()) });
          if (!tx.ok) {
            setStep(key, failedTx(tx));
            return "stop";
          }
          addTx(tx);
          update((st) => ({ ...st, spentUsd: st.spentUsd + (b.quotedPriceUsd ?? b.priceUsd) }));
          const escrow = liveRef.current?.escrow ?? "FlightEscrow";
          setStep(key, { status: "done", detail: `${b.priceQor ?? "?"} QOR from your budget in ${shortAddr(escrow, 8, 4)}, locked for this booking`, msg: tx.msg, ...txStep(tx), at: Date.now() });
          return "next";
        }
        case "order": {
          if (b.scenario === "order_fail") {
            // The refund runs as its own step, so a reload can resume it.
            setStep(key, { status: "failed", detail: "Duffel: offer_no_longer_available (sold out)", at: Date.now() });
            patchBooking((bk) => ({ ...bk, steps: [...bk.steps.filter((st) => st.status !== "pending"), { key: "refund", status: "pending" }] }));
            return "next";
          }
          setStep(key, { status: "done", detail: `Airline order ord_${fakeHash().slice(2, 14)} created (Duffel sandbox)`, at: Date.now() });
          return "next";
        }
        case "refund": {
          const amount = b.quotedPriceUsd ?? b.priceUsd;
          const r = await chain.cancelBooking({ offerId: offer!.id, amountUsd: amount, bookingId: b.bookingId, session: liveSession(latest()) });
          if (cancelled) return "stop";
          const tx = r.tx;
          if (!tx.ok) {
            // The fare stays locked; the failure callout shows the bookingId and when it refunds (D-26).
            setStep(key, { ...failedTx(tx), actor: "merchant" });
            return "stop";
          }
          addTx(tx);
          // Live: the merchant signed the CancelProof, the agent EOA submitted cancel() (D-19),
          // then one balance read of the refund address shows the money is back (D-18, D-10).
          const detail = `${b.priceQor ?? "?"} QOR back to your budget in FlightEscrow (${shortAddr(r.refundTo ?? "", 8, 4)}) · submitted by agent · ${r.balanceQor ? `budget now ${r.balanceQor}` : (r.readError ?? "budget not read")}`;
          refunded(amount, { status: "done", detail, actor: "merchant", msg: "Refunded · FlightEscrow.cancel()", readResult: r.readResult, ...txStep(tx), at: Date.now() });
          return "stop";
        }
        case "ticket": {
          const pnr = fakePnr();
          patchBooking((bk) => ({ ...bk, pnr }));
          setStep(key, { status: "done", detail: `Booking ref ${pnr}`, at: Date.now() });
          return "next";
        }
        case "proof": {
          const pnr = latest().booking?.pnr ?? "";
          const r = await chain.confirmTicket({ offerId: offer!.id, amountUsd: b.quotedPriceUsd ?? b.priceUsd, bookingId: b.bookingId, pnr, session: liveSession(latest()) });
          const tx = r.proof;
          // The merchant signs the TicketProof; the agent's EOA only submits it (D-19).
          if (!tx.ok) {
            setStep(key, { ...failedTx(tx), actor: "merchant" });
            return "stop";
          }
          releaseRef.current = r.release;
          addTx(tx);
          patchBooking((bk) => ({ ...bk, proofSigPreview: r.sigPreview }));
          setStep(key, {
            status: "done",
            detail: `ML-DSA-87 signature ${r.sigBytes?.toLocaleString() ?? "?"} bytes · verified on-chain by confirmTicket() · submitted by agent`,
            actor: "merchant",
            msg: "FlightEscrow.confirmTicket()",
            ...txStep(tx),
            at: Date.now(),
          });
          return "next";
        }
        case "release": {
          // The payout is the `Released` event of the confirmTicket() tx sent in the proof step.
          const tx = releaseRef.current;
          releaseRef.current = null;
          const proofStep = latest().booking?.steps.find((x) => x.key === "proof");
          if (tx && tx.hash !== proofStep?.hash) addTx(tx);
          // After a reload the ref is gone; fall back to the proof tx, which carries the event.
          const shown = tx ?? proofStep;
          update((st) => ({
            ...st,
            booking: st.booking
              ? {
                  ...st.booking,
                  status: "succeeded",
                  steps: st.booking.steps.map((x) =>
                    x.key === "release"
                      ? {
                          ...x,
                          status: "done",
                          detail: `${b.priceQor ?? "?"} QOR → merchant ${shortAddr(liveRef.current?.addresses?.merchant.account.evm ?? "", 8, 4)} · same tx as the ticket proof`,
                          hash: shown?.hash,
                          source: shown?.source,
                          explorerUrl: shown?.explorerUrl,
                          at: Date.now(),
                        }
                      : x,
                  ),
                }
              : st.booking,
          }));
          return "stop";
        }
        default:
          return "stop";
      }
    }

    (async () => {
      await wait(200);
      while (!cancelled) {
        const b = latest().booking;
        if (!b || b.status !== "running") return;
        // A failed step ends the run; nothing after it runs (also after a reload).
        if (b.steps.some(stopsRun)) return;
        const next = b.steps.find((st) => st.status === "pending" || st.status === "running");
        if (!next) return;
        // Only a step left over from before a reload is "running" here.
        const recovered = next.status === "running" ? await recover(next.key) : undefined;
        if (cancelled) return;
        const result = recovered ?? (await run(next.key));
        if (result === "stop") return;
      }
    })();

    return () => {
      cancelled = true;
    };
    // Restart the runner only when a different booking starts, or the owner tries a failed step again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, booking?.offerId, booking?.status === "running", attempt]);

  useEffect(() => {
    if (booking?.status !== "succeeded" || stay) return;
    const t = setTimeout(() => router.push("/ticket"), 3500);
    return () => clearTimeout(t);
  }, [booking?.status, stay, router]);

  if (!ready) return null;
  if (!booking || !offer || !state.signed) {
    return (
      <>
        <FlowBand current={3} title="Gate check" />
        <EmptyState title="No booking yet" body="Let the agent pick a flight first." href={state.signed ? "/search" : "/"} cta={state.signed ? "Back to search" : "Set up a trip"} />
      </>
    );
  }

  const m = state.draft;
  const price = booking.quotedPriceUsd ?? booking.priceUsd;
  const alternative = rankOffers(OFFERS, m).passed.find((o) => o.id !== offer.id);
  const locked = booking.steps.find((s) => s.key === "lock")?.status === "done";
  const liveDone = (key: BookingStepKey) => booking.steps.some((s) => s.key === key && s.status === "done" && s.source === "live" && !!s.hash);
  // A step failed (timeout, RPC error, revert): nothing is resent until the owner asks (D-26).
  // The order step's Duffel failure is handled by the refund step, not here.
  const liveFailed = booking.status === "running" ? booking.steps.find(stopsRun) : undefined;
  // book() succeeded on diana but neither payout nor refund did: the QOR waits in FlightEscrow.
  const stuckInEscrow = liveDone("lock") && !liveDone("proof") && !liveDone("refund") && !!liveFailed;

  /**
   * Run the failed step again. It restarts as "running", so a step that broadcasts first asks
   * diana whether its tx already landed (the reload path, D-28) instead of sending it twice.
   */
  function tryAgain() {
    patchBooking((b) => ({ ...b, steps: b.steps.map((st) => (stopsRun(st) ? { key: st.key, status: RECOVERABLE.includes(st.key) ? "running" : "pending" } : st)) }));
    setAttempt((n) => n + 1);
  }

  function retryWith(o: typeof offer) {
    if (!o) return;
    update((s) => ({ ...s, booking: newBooking(o, "normal") }));
  }

  function searchAgain() {
    update((s) => ({ ...s, booking: undefined, agent: undefined }));
    router.push("/search");
  }

  return (
    <>
      <FlowBand current={3} title="Gate check" subtitle="Money moves only when every step passes. If anything fails, it stays with you." />

      <div className="mx-auto -mt-14 grid max-w-[1440px] gap-6 px-4 pb-24 lg:grid-cols-[1fr_380px] lg:px-8">
        <div className="min-w-0 space-y-5">
          {booking.status === "blocked" && (
            <Callout tone="block" icon={<ShieldX className="size-6" />} title="Blocked by the gate">
              <p>
                The final quote jumped to <b>{usd(price)}</b>, over your {usd(m.maxFareUsd)} cap. The agent stopped before paying. Nothing left your wallet.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                {alternative && (
                  <PrimaryButton onClick={() => retryWith(alternative)}>
                    Book {alternative.flightNo} · {usd(alternative.priceUsd)} instead
                  </PrimaryButton>
                )}
                <GhostButton onClick={searchAgain}>Back to search</GhostButton>
              </div>
            </Callout>
          )}
          {liveFailed && (
            <Callout tone="warn" icon={<AlertTriangle className="size-6" />} title={`Couldn't complete: ${STEP_META[liveFailed.key].title}`}>
              <p>{liveFailed.detail ?? "failed"}. Nothing was sent again.</p>
              {stuckInEscrow && <EscrowNotice bookingId={booking.bookingId} />}
              <div className="mt-4 flex flex-wrap gap-3">
                <PrimaryButton onClick={tryAgain}>Try again</PrimaryButton>
                {!liveDone("lock") && <GhostButton onClick={searchAgain}>Back to search</GhostButton>}
              </div>
            </Callout>
          )}
          {booking.status === "refunded" && (
            <Callout tone="warn" icon={<RotateCcw className="size-6" />} title={`Booking failed. ${usd(price)} refunded.`}>
              <p>No ticket, no payout. The contract refunded you automatically.</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <PrimaryButton onClick={searchAgain}>Search again</PrimaryButton>
              </div>
            </Callout>
          )}
          {booking.status === "succeeded" && (
            <Callout tone="pass" icon={<CheckCircle2 className="size-6" />} title={`Ticketed · Booking ref ${booking.pnr}`}>
              <p>Escrow paid {usd(price)} only after verifying the signed ticket proof. {!stay && "Opening your ticket…"}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <PrimaryButton onClick={() => router.push("/ticket")}>
                  View ticket <ArrowRight className="size-5" />
                </PrimaryButton>
                {!stay && <GhostButton onClick={() => setStay(true)}>Stay here</GhostButton>}
              </div>
            </Callout>
          )}

          <Card className="p-6">
            <h2 className="mb-5 text-lg font-bold text-ink">Steps</h2>
            <ol className="relative space-y-0">
              {booking.steps.map((st, i) => {
                const meta = STEP_META[st.key];
                const actor = st.actor ?? meta.actor;
                const msg = st.msg ?? meta.msg;
                // Live verify is the pqcVerify eth_call on diana, not browser crypto.
                const realCrypto = REAL_CRYPTO.includes(st.key) && !(st.key === "verify" && st.source === "live");
                const last = i === booking.steps.length - 1;
                return (
                  <li key={st.key} className="relative flex gap-4 pb-6 last:pb-0">
                    {!last && <span className={cx("absolute top-9 left-[17px] h-[calc(100%-2rem)] w-0.5", st.status === "done" ? "bg-pass" : "bg-line")} aria-hidden />}
                    <StatusDot status={st.status} />
                    <div className="min-w-0 flex-1 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={cx("font-bold", st.status === "pending" ? "text-muted" : st.status === "failed" ? "text-block" : "text-ink")}>{meta.title}</p>
                        <Pill tone={ACTOR_TONE[actor]}>{msg?.startsWith("agent EOA") ? "Agent EOA" : ACTOR_LABEL[actor]}</Pill>
                        {st.status === "done" && realCrypto && <SourceTag kind="crypto" />}
                        {st.source === "live" && (st.status === "done" || (st.status === "failed" && st.readResult && !st.hash)) && <SourceTag kind={st.hash ? "live-tx" : "live-read"} />}
                        {st.status === "done" && st.source === "live" && st.hash && st.readResult && <SourceTag kind="live-read" />}
                      </div>
                      {msg && <p className="font-mono text-xs text-muted">{msg}</p>}
                      {st.detail && <p className={cx("mt-1 text-sm", st.status === "failed" ? "text-block" : "text-ink-2")}>{st.detail}</p>}
                    </div>
                    <div className="hidden shrink-0 pt-1 text-right sm:block">
                      {st.hash && <HashText value={st.hash} head={8} tail={4} explorerUrl={st.explorerUrl} />}
                      {st.at && <p className="tabular text-[11px] text-muted">{new Date(st.at).toLocaleTimeString("zh-TW", { hour12: false })}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-32 lg:self-start">
          <Card className="p-5">
            <p className="mb-3 text-sm font-bold text-muted">Your flight</p>
            <div className="flex items-center gap-3">
              <AirlineBadge offer={offer} />
              <div>
                <p className="font-bold text-ink">
                  {offer.carrier} {offer.flightNo}
                </p>
                <p className="text-sm text-muted">{formatDateLong(offer.date)}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-3">
              <div>
                <p className="tabular text-xl font-bold text-ink">{offer.depart}</p>
                <p className="text-xs text-muted">{offer.from}</p>
              </div>
              <p className="text-center text-xs text-muted">{formatDuration(offer.durationMin)}</p>
              <div className="text-right">
                <p className="tabular text-xl font-bold text-ink">{offer.arrive}</p>
                <p className="text-xs text-muted">{offer.to}</p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
              <span className="text-sm text-ink-2">{state.passenger?.displayName ?? "Traveler"}</span>
              <span className="text-right">
                <span className={cx("tabular block text-2xl font-bold", price > m.maxFareUsd ? "text-block" : "text-brand")}>{usd(price)}</span>
                {booking.priceQor && <span className="tabular block text-xs text-muted">≈ {booking.priceQor} QOR on diana</span>}
              </span>
            </div>
          </Card>

          <Card className="p-5">
            <p className="mb-3 text-sm font-bold text-muted">Budget</p>
            <Budget max={m.maxFareUsd} used={booking.status === "refunded" ? 0 : locked ? price : 0} pending={!locked ? price : 0} />
            <p className="mt-3 text-xs text-ink-2">Only you can raise the cap, in your QoreX wallet.</p>
          </Card>

          <Card className="space-y-3 p-5 text-sm">
            <p className="inline-flex items-center gap-2 font-bold text-muted">
              <Lock className="size-4 text-pq" /> Security
            </p>
            <p className="text-ink">The merchant gets your passport as ML-KEM-1024 ciphertext. The agent never sees it.</p>
            {/* The deployed FlightEscrow from the server config, never a placeholder (D-02, D-21). */}
            {escrowAddr ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-ink-2">
                  Escrow <Pill tone="pass">Real · diana</Pill>
                </span>
                <a
                  href={explorerAddressUrl(escrowAddr)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`FlightEscrow ${escrowAddr} on the QoreChain explorer`}
                  className="inline-flex items-center gap-1 font-mono text-xs text-brand hover:underline"
                >
                  {shortAddr(escrowAddr, 8, 4)}
                  <ExternalLink className="size-3" />
                </a>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <span className="text-ink-2">Escrow</span>
                <span className="text-xs text-muted">not available</span>
              </div>
            )}
            <p className="text-xs text-muted">
              Steps tagged “Live tx” are transactions on diana; every signature is checked on-chain.{" "}
              <Link href="/ticket#proofs" className="text-brand hover:underline">
                All proofs
              </Link>
            </p>
          </Card>
        </aside>
      </div>
    </>
  );
}

/** book() succeeded but the booking never finished on-chain: the QOR stays Locked until refund() opens (D-26). */
function EscrowNotice({ bookingId }: { bookingId?: string }) {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-1">
      Your QOR is locked in FlightEscrow for booking {bookingId ? <HashText value={bookingId} head={10} tail={6} /> : "(unknown id)"}. Refunds after the ticket window.
    </p>
  );
}

function StatusDot({ status }: { status: BookingStep["status"] }) {
  return (
    <span
      className={cx(
        "relative z-10 grid size-9 shrink-0 place-items-center rounded-full border-2",
        status === "done" && "border-pass bg-pass text-night",
        status === "running" && "border-brand bg-surface text-brand",
        status === "failed" && "border-block bg-block text-white",
        status === "pending" && "border-line bg-surface text-muted",
        status === "skipped" && "border-line bg-canvas text-muted",
      )}
    >
      {status === "done" && <Check className="size-4" strokeWidth={3} />}
      {status === "running" && <Spinner />}
      {status === "failed" && <X className="size-4" strokeWidth={3} />}
    </span>
  );
}

function Budget({ max, used, pending }: { max: number; used: number; pending: number }) {
  const usedPct = Math.min(100, (used / max) * 100);
  const pendingPct = Math.min(100 - usedPct, (pending / max) * 100);
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-canvas">
        <span className="h-full bg-brand transition-all" style={{ width: `${usedPct}%` }} />
        <span className="h-full bg-brand-100 transition-all" style={{ width: `${pendingPct}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-xs">
        <span className="text-ink-2">
          Locked <b className="tabular text-ink">{usd(used)}</b>
        </span>
        <span className="text-muted">Cap {usd(max)}</span>
      </div>
    </div>
  );
}

function Callout({ tone, icon, title, children }: { tone: "pass" | "block" | "warn"; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  const styles = {
    pass: "border-pass/30 bg-pass-50 text-pass",
    block: "border-block/30 bg-block-50 text-block",
    warn: "border-warn/30 bg-warn-50 text-warn",
  }[tone];
  return (
    <div className={cx("animate-fade-up rounded-2xl border p-5", styles)} role="status">
      <p className="mb-2 inline-flex items-center gap-2 text-lg font-bold">
        {tone === "block" ? icon : tone === "warn" ? <AlertTriangle className="size-6" /> : icon}
        {title}
      </p>
      <div className="text-sm text-ink">{children}</div>
    </div>
  );
}
