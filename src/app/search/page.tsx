"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Lock, Pause, Play, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import { AgentFeed } from "@/components/AgentFeed";
import { FlightCard } from "@/components/FlightCard";
import { HeldBookingNotice } from "@/components/HeldBookingNotice";
import { EmptyState, FlowBand } from "@/components/FlowBand";
import { Card, cx, GhostButton, PrimaryButton } from "@/components/ui";
import { searchOffers } from "@/lib/chain";
import { rankOffers } from "@/lib/gate";
import { CABIN_LABEL, formatDateLong, formatRange, formatShortDate, usd } from "@/lib/mandate";
import { formatDuration } from "@/lib/offers";
import { heldInEscrow, newBooking } from "@/lib/booking";
import { liveSession, useApp } from "@/lib/store";
import type { AgentRun, FeedItem, Offer } from "@/lib/types";

type Sort = "agent" | "price" | "fast";

/** At most this many cards: the best that passed, then a few the gate blocked (#33). */
const MAX_CARDS = 12;
const BLOCKED_EXAMPLES = 3;

let feedSeq = 0;
function feed(who: FeedItem["who"], text: string, tone?: FeedItem["tone"]): FeedItem {
  feedSeq += 1;
  return { id: `f${Date.now()}_${feedSeq}`, at: Date.now(), who, text, tone };
}

const IDLE: AgentRun = { phase: "idle", feed: [], shownOffers: 0, checkedOffers: 0 };

export default function SearchPage() {
  const router = useRouter();
  const { state, ready, update, wait, latest } = useApp();
  const m = state.draft;
  const [sort, setSort] = useState<Sort>("agent");
  const [onlyPassed, setOnlyPassed] = useState(false);
  /** Bumped by "Search again" so the agent runs once more. */
  const [runId, setRunId] = useState(0);
  const search = state.search && state.search.mandateHash === state.signed?.hash ? state.search : undefined;
  const offers = useMemo(() => search?.offers ?? [], [search]);
  const ranking = useMemo(() => rankOffers(offers, m), [offers, m]);
  /** The cards: the agent's best that passed, then a few blocked examples. */
  const display = useMemo(() => {
    const blocked = ranking.blocked.slice(0, BLOCKED_EXAMPLES);
    return [...ranking.passed.slice(0, MAX_CARDS - blocked.length), ...blocked];
  }, [ranking]);
  const run: AgentRun = state.agent ?? IDLE;
  const startedRef = useRef(false);
  // The clock is read only in the browser (Next.js prerenders this page without it).
  const [now, setNow] = useState<number | undefined>(undefined);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const expired = !!search && now !== undefined && now > search.expiresAt;

  function setRun(fn: (r: AgentRun) => AgentRun) {
    update((s) => ({ ...s, agent: fn(s.agent ?? IDLE) }));
  }
  function push(item: FeedItem) {
    setRun((r) => ({ ...r, feed: [...r.feed, item] }));
  }

  function book(offer: Offer) {
    // Never replace a booking whose QOR FlightEscrow still holds: the app would lose track of it.
    if (heldInEscrow(latest().booking)) return;
    // Nor book an offer Duffel no longer sells.
    const kept = latest().search;
    if (kept && Date.now() > kept.expiresAt) return;
    update((s) => ({
      ...s,
      agent: s.agent ? { ...s.agent, phase: "handoff", countdown: undefined } : s.agent,
      booking: newBooking(offer),
    }));
    router.push("/checkout");
  }

  function searchAgain() {
    if (heldInEscrow(latest().booking)) return;
    update((s) => ({ ...s, search: undefined, agent: undefined, booking: undefined }));
    setRunId((n) => n + 1);
  }

  // Run the agent once per mandate. Each await is cancellable so StrictMode's double mount is safe.
  useEffect(() => {
    if (!ready || !state.signed || startedRef.current) return;
    // Keep a finished or paused run; restart one that was interrupted by navigating away.
    if (state.agent && (state.agent.phase === "handoff" || state.agent.phase === "paused")) return;
    // A booking still holds QOR in escrow: the agent doesn't search or book until it settles.
    if (heldInEscrow(state.booking)) return;
    startedRef.current = true;
    let cancelled = false;
    const signedHash = state.signed.hash;
    const session = liveSession(state);

    (async () => {
      await wait(300);
      if (cancelled) return;
      setRun(() => ({ phase: "parsing", feed: [], shownOffers: 0, checkedOffers: 0 }));
      push(feed("agent", `Read mandate: ${m.origin.city} → ${m.destination.city}, ${formatRange(m.departFrom, m.departTo)}, ${CABIN_LABEL[m.cabin]}, max ${usd(m.maxFareUsd)}`));
      await wait(600);
      if (cancelled) return;
      setRun((r) => ({ ...r, phase: "querying" }));

      // A reload reuses the search for this mandate; Duffel is asked only once (#33).
      let found = latest().search?.mandateHash === signedHash ? latest().search : undefined;
      if (!found) {
        push(feed("merchant", `Searching Duffel… ${m.origin.code} → ${m.destination.code}, ${formatRange(m.departFrom, m.departTo)}`));
        const r = session ? await searchOffers(m, session) : { ok: false as const, code: "no session", reason: "This tab has no session for the signed mandate; sign it again" };
        if (cancelled) return;
        if (!r.ok) {
          push(feed("merchant", `Duffel search failed: ${r.code} · ${r.reason}`, "block"));
          push(feed("agent", "No offers, so the agent won't book. Nothing was spent.", "block"));
          setRun((x) => ({ ...x, phase: "paused" }));
          return;
        }
        found = { ...r, mandateHash: signedHash };
        update((s) => ({ ...s, search: found }));
        const searched = r.days.filter((d) => d.status === "ok").length;
        push(feed("merchant", `Got ${r.offers.length} offers from Duffel for ${searched} day${searched === 1 ? "" : "s"}`));
        for (const d of r.days.filter((x) => x.status === "failed")) push(feed("merchant", `${formatShortDate(d.date)}: no answer (${d.reason})`, "block"));
        const skipped = r.days.filter((d) => d.status === "skipped");
        if (skipped.length) push(feed("agent", `Your window is longer than 7 days: searched the first 7, skipped ${skipped.length}`));
        if (r.dropped) push(feed("agent", `Left out ${r.dropped} offer${r.dropped === 1 ? "" : "s"} FlyGate can't book: no US$ rate for their currency, or not a whole one-way fare`));
      }
      // Offers kept from an earlier run may have expired meanwhile: the agent books none of them.
      if (Date.now() > found.expiresAt) {
        push(feed("agent", "These Duffel offers have expired, so the agent won't book one. Search again for current prices.", "block"));
        setRun((r) => ({ ...r, phase: "paused" }));
        return;
      }
      const all = found.offers;
      const ranked = rankOffers(all, m);
      const blockedShown = ranked.blocked.slice(0, BLOCKED_EXAMPLES);
      const cards = [...ranked.passed.slice(0, MAX_CARDS - blockedShown.length), ...blockedShown];
      setRun((r) => ({ ...r, shownOffers: cards.length }));
      await wait(500);
      if (cancelled) return;
      setRun((r) => ({ ...r, phase: "checking" }));
      push(feed("gate", `Checking all ${all.length} offers: fare, refund, cabin, date, route, stops`));
      for (let i = 1; i <= cards.length; i++) {
        await wait(220);
        if (cancelled) return;
        setRun((r) => ({ ...r, checkedOffers: i }));
      }
      for (const o of blockedShown) push(feed("gate", `Blocked ${o.flightNo}: ${ranked.verdicts[o.id].firstFail?.detail}`, "block"));
      push(feed("gate", `${ranked.passed.length} passed, ${ranked.blocked.length} blocked`, "pass"));
      await wait(700);
      if (cancelled) return;
      setRun((r) => ({ ...r, phase: "ranking" }));
      push(feed("agent", "Ranking the ones that passed: price, flight time, stops"));
      await wait(900);
      if (cancelled) return;
      const pick = ranked.pick;
      if (!pick) {
        push(feed("agent", "No flight passed the gate. The agent won't book.", "block"));
        setRun((r) => ({ ...r, phase: "paused" }));
        return;
      }
      setRun((r) => ({ ...r, pickId: pick.id, pickReason: ranked.reason }));
      push(feed("agent", `Picked ${pick.flightNo} · ${usd(pick.priceUsd)}. ${ranked.reason ?? ""}`, "pick"));
      push(feed("agent", "Inside your mandate, so no need to ask you. Booking in 5s."));
      for (let c = 5; c >= 1; c--) {
        if (cancelled) return;
        if (latest().agent?.phase === "paused") return;
        setRun((r) => ({ ...r, phase: "countdown", countdown: c }));
        await wait(1000);
      }
      if (cancelled || latest().agent?.phase === "paused") return;
      if (Date.now() > found.expiresAt) {
        push(feed("agent", "The offers expired during the countdown, so the agent won't book. Search again for current prices.", "block"));
        setRun((r) => ({ ...r, phase: "paused" }));
        return;
      }
      book(pick);
    })();

    return () => {
      cancelled = true;
      startedRef.current = false;
    };
    // The run is keyed on readiness, the signed mandate and "Search again" only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, state.signed, runId]);

  if (!ready) return null;
  if (!state.signed) {
    return (
      <>
        <FlowBand current={2} title="Agent search" />
        <EmptyState title="No mandate yet" body="Sign a mandate first, then the agent can book." href="/" cta="Set up a trip" />
      </>
    );
  }

  const shown = display.slice(0, run.shownOffers);
  const checkedIds = new Set(display.slice(0, run.checkedOffers).map((o) => o.id));
  let list = [...shown];
  if (onlyPassed) list = list.filter((o) => !checkedIds.has(o.id) || ranking.verdicts[o.id].ok);
  if (sort === "price") list.sort((a, b) => a.priceUsd - b.priceUsd);
  if (sort === "fast") list.sort((a, b) => a.durationMin - b.durationMin);

  const busy = ["parsing", "querying", "checking", "ranking", "countdown"].includes(run.phase);
  const allChecked = display.length > 0 && run.checkedOffers >= display.length;
  const pick = offers.find((o) => o.id === run.pickId);
  const ruleCounts = ["fare", "refund", "cabin", "date", "route", "direct"].map((k) => {
    const pass = offers.filter((o) => ranking.verdicts[o.id].checks.find((c) => c.key === k)?.ok).length;
    return { key: k, pass, total: allChecked ? offers.length : 0 };
  });
  const RULE_LABEL: Record<string, string> = {
    fare: `Fare ≤ ${usd(m.maxFareUsd)}`,
    refund: m.refundableOnly ? "Refundable only" : "Any fare type",
    cabin: CABIN_LABEL[m.cabin],
    date: `Departs ${formatRange(m.departFrom, m.departTo)}`,
    route: `${m.origin.airports.join("/")} → ${m.destination.airports.join("/")}`,
    direct: m.directOnly ? "Nonstop only" : "Stops OK",
  };
  const cheapest = offers.length ? Math.min(...offers.map((o) => o.priceUsd)) : undefined;
  const fastest = offers.length ? Math.min(...offers.map((o) => o.durationMin)) : undefined;

  return (
    <>
      <FlowBand current={2} title={`${m.origin.city} → ${m.destination.city}`} subtitle={`One-way · 1 adult · ${CABIN_LABEL[m.cabin]} · max ${usd(m.maxFareUsd)}`}>
        {run.phase === "countdown" && pick && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/15 px-4 py-3 backdrop-blur">
            <span className="tabular text-3xl font-black">{run.countdown}</span>
            <span className="text-sm">
              seconds to auto-book
              <br />
              {pick.flightNo} · {usd(pick.priceUsd)}
            </span>
            <button
              type="button"
              onClick={() => setRun((r) => ({ ...r, phase: "paused", countdown: undefined }))}
              className="inline-flex items-center gap-1 rounded-lg bg-surface px-3 py-2 text-sm font-bold text-brand"
            >
              <Pause className="size-4" /> Pause
            </button>
          </div>
        )}
      </FlowBand>

      <div className="mx-auto -mt-14 max-w-[1440px] space-y-5 px-4 pb-24 lg:px-8">
        {/* Date strip: only the mandate's days, with Duffel's lowest fare before gate checks */}
        {search && (
          <Card className="overflow-x-auto p-0">
            <div className="flex min-w-max">
              {search.days.map((d) => {
                const active = d.date === pick?.date;
                return (
                  <div key={d.date} className={cx("min-w-[132px] flex-1 border-r border-line px-3 py-3 text-center last:border-0", active && "border-b-2 border-b-ink", d.status !== "ok" && "bg-canvas/70")}>
                    <p className={cx("text-sm", d.status === "ok" ? "font-bold text-ink" : "text-muted")}>{formatDateLong(d.date)}</p>
                    <p className={cx("tabular text-sm", d.status === "ok" ? "text-ink-2" : "text-muted")}>
                      {d.status === "ok" && (d.lowestUsd !== undefined ? `from ${usd(d.lowestUsd)}` : "No flights")}
                      {d.status === "failed" && "Duffel didn't answer"}
                      {d.status === "skipped" && (
                        <span className="inline-flex items-center gap-1">
                          <Lock className="size-3" /> Not searched
                        </span>
                      )}
                    </p>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {heldInEscrow(state.booking) && <HeldBookingNotice booking={state.booking} />}

        {expired && !state.booking && (
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <p className="text-sm text-ink">These Duffel offers have expired. Search again for current prices.</p>
            <GhostButton onClick={searchAgain}>
              <RotateCcw className="size-4" /> Search again
            </GhostButton>
          </Card>
        )}

        <div className="grid gap-5 lg:grid-cols-[260px_1fr] xl:grid-cols-[260px_1fr_320px]">
          {/* Gate conditions as filters */}
          <aside className="space-y-4">
            <Card className="p-5">
              <p className="mb-1 inline-flex items-center gap-2 text-lg font-bold text-ink">
                <ShieldCheck className="size-5 text-brand" /> Gate rules
              </p>
              <p className="mb-4 text-xs text-muted">
                {offers.length} offers from Duffel · {allChecked ? "all checked" : "checking"}
              </p>
              <ul className="space-y-3">
                {ruleCounts.map((r) => (
                  <li key={r.key} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-ink">{RULE_LABEL[r.key]}</span>
                    <span className={cx("tabular text-xs", r.total && r.pass < r.total ? "text-block" : "text-muted")}>
                      {r.total ? `${r.pass}/${r.total} pass` : "—"}
                    </span>
                  </li>
                ))}
              </ul>
              <label className="mt-5 flex cursor-pointer items-center gap-2 border-t border-line pt-4 text-sm text-ink">
                <input type="checkbox" className="size-4 accent-brand" checked={onlyPassed} onChange={(e) => setOnlyPassed(e.target.checked)} />
                Only show flights that passed
              </label>
            </Card>
            <Card className="p-5 text-sm text-ink-2">
              <p className="mb-1 font-bold text-ink">AI ranks. The gate decides.</p>
              <p>The AI reads your request and ranks flights. Fixed code and on-chain rules decide what it may buy.</p>
            </Card>
          </aside>

          {/* Results */}
          <main className="min-w-0 space-y-4">
            <div className="hero-band relative overflow-hidden rounded-2xl px-6 py-5 text-white">
              <p className="text-lg font-bold">
                {run.phase === "querying" && "Searching Duffel…"}
                {run.phase === "checking" && "The gate is checking each offer…"}
                {run.phase === "ranking" && "The agent is ranking flights that passed…"}
                {run.phase === "countdown" && `The agent picked ${pick?.flightNo}. Booking now.`}
                {run.phase === "paused" && (expired ? "These offers have expired" : pick ? "Auto-booking paused. Pick a flight yourself." : search ? "No flight passed the gate" : "The Duffel search failed")}
                {(run.phase === "handoff" || run.phase === "idle" || run.phase === "parsing") && "Agent search"}
              </p>
              <p className="text-sm text-white/85">
                {search ? `${offers.length} offers → ${allChecked ? `${ranking.passed.length} passed the gate` : "checking"}` : "Waiting for Duffel"}
              </p>
            </div>

            <div className="grid grid-cols-3 overflow-hidden rounded-2xl border border-line bg-surface text-center">
              {(
                [
                  ["agent", "Agent pick", pick ? usd(pick.priceUsd) : "—"],
                  ["price", "Cheapest", cheapest !== undefined ? usd(cheapest) : "—"],
                  ["fast", "Fastest", fastest !== undefined ? formatDuration(fastest) : "—"],
                ] as const
              ).map(([key, label, sub]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSort(key)}
                  className={cx("border-b-2 px-3 py-3", sort === key ? "border-ink" : "border-transparent hover:bg-canvas")}
                >
                  <p className="font-bold text-ink">{label}</p>
                  <p className="tabular text-sm text-ink-2">{sub}</p>
                </button>
              ))}
            </div>

            {run.phase === "querying" && run.shownOffers === 0 && <SkeletonCards />}

            {list.map((o) => {
              const checked = checkedIds.has(o.id);
              const picked = allChecked && o.id === run.pickId;
              return (
                <FlightCard
                  key={o.id}
                  offer={o}
                  verdict={ranking.verdicts[o.id]}
                  checked={checked}
                  picked={picked}
                  pickReason={picked ? run.pickReason : undefined}
                  disabled={!allChecked}
                  selectLabel={picked ? "Book this" : "Choose instead"}
                  onSelect={() => book(o)}
                />
              );
            })}
          </main>

          {/* Agent feed */}
          <aside className="space-y-4 lg:col-span-2 xl:col-span-1">
            <div className="xl:sticky xl:top-32">
              <AgentFeed items={run.feed} busy={busy} />
              {run.phase === "paused" && !search && (
                <GhostButton className="mt-4 w-full" onClick={searchAgain}>
                  <RotateCcw className="size-4" /> Search again
                </GhostButton>
              )}
              {run.phase === "paused" && pick && !expired && (
                <PrimaryButton className="mt-4 w-full" onClick={() => book(pick)}>
                  <Play className="size-4" /> Let the agent book {pick.flightNo}
                </PrimaryButton>
              )}
              {run.phase === "countdown" && pick && (
                <PrimaryButton className="mt-4 w-full" onClick={() => book(pick)}>
                  <Sparkles className="size-4" /> Book now
                </PrimaryButton>
              )}
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

function SkeletonCards() {
  return (
    <div className="space-y-4" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-36 animate-pulse rounded-2xl border border-line bg-surface" />
      ))}
    </div>
  );
}
