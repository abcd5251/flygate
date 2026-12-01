"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Clock, Mail, ShieldCheck, Ticket } from "lucide-react";
import { AgentFeed } from "@/components/AgentFeed";
import { FlightCard } from "@/components/FlightCard";
import { EmptyState, FlowBand } from "@/components/FlowBand";
import { Card, PrimaryButton } from "@/components/ui";
import { heldInEscrow } from "@/lib/booking";
import { checkOffer } from "@/lib/gate";
import { CABIN_LABEL, formatRange, mandateRules, usd } from "@/lib/mandate";
import { useApp } from "@/lib/store";
import { fetchTrip } from "@/lib/trips";
import type { TripStatus, TripView } from "@/lib/types";

const WORKING: TripStatus[] = ["searching", "holding"];

const TITLE: Record<TripStatus, string> = {
  searching: "The agent is searching",
  holding: "Holding a seat for you",
  held: "Seat held",
  no_match: "No flight held",
  failed: "The agent stopped",
  expired: "The hold lapsed",
  paid: "Paid and ticketed",
};

/** "2 h 05 min" until `iso`, or undefined once it passed. */
function timeLeft(iso: string, now: number): string | undefined {
  const ms = Date.parse(iso) - now;
  if (!(ms > 0)) return undefined;
  const min = Math.floor(ms / 60_000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** One trip: the agent's progress, and with the review link's token, the held flight to approve. */
export function TripClient({ id, token }: { id: string; token?: string }) {
  const router = useRouter();
  const { state, update } = useApp();
  const [trip, setTrip] = useState<TripView | undefined>();
  const [error, setError] = useState<{ reason: string; gone?: boolean } | undefined>();
  const [now, setNow] = useState<number | undefined>();

  // Follow the agent: every 2 s while it works, then every 30 s (the hold may lapse, or get paid).
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const r = await fetchTrip(id, token);
      if (cancelled) return;
      if (r.ok) {
        setTrip(r.trip);
        setError(undefined);
      } else setError({ reason: r.reason, gone: r.gone });
      setNow(Date.now());
      if (r.ok || !r.gone) timer = setTimeout(poll, r.ok && WORKING.includes(r.trip.status) ? 2000 : 30_000);
    }
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, token]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  if (error?.gone) {
    return (
      <>
        <FlowBand current={1} title="Trip not found" />
        <EmptyState title="No such trip" body="This link doesn't match a trip on this server." href="/" cta="Start a new trip" />
      </>
    );
  }
  if (!trip) {
    return (
      <>
        <FlowBand current={1} title="Loading your trip…" subtitle={error?.reason} />
      </>
    );
  }

  const m = trip.request;
  const held = trip.held;
  const busy = WORKING.includes(trip.status);
  const left = held && now !== undefined ? timeLeft(held.payBy, now) : undefined;
  const sameBooking = held && state.booking?.orderId === held.orderId ? state.booking : undefined;
  const otherInEscrow = heldInEscrow(state.booking) && !sameBooking;

  /** Approve on /mandate: one wallet signature for exactly this flight (ADR-0005). */
  function approve() {
    if (!held || !token) return;
    update((s) => ({
      ...s,
      tripId: trip!.id,
      trip: { id: trip!.id, token, held },
      draft: held.mandate,
      signed: undefined,
      booking: undefined,
    }));
    router.push("/mandate");
  }

  return (
    <>
      <FlowBand
        current={1}
        title={held && trip.status === "held" ? `${TITLE.held}: ${held.offer.flightNo}` : TITLE[trip.status]}
        subtitle={`${m.origin.city} → ${m.destination.city} · ${formatRange(m.departFrom, m.departTo)} · ${CABIN_LABEL[m.cabin]} · max ${usd(m.maxFareUsd)}`}
      />

      <div className="mx-auto -mt-14 grid max-w-[1440px] gap-6 px-4 pb-24 lg:grid-cols-[1fr_380px] lg:px-8">
        <main className="min-w-0 space-y-5">
          {busy && (
            <Card className="flex items-start gap-4 p-6">
              <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand">
                <Mail className="size-6" />
              </span>
              <div>
                <p className="font-bold text-ink">You can close this page.</p>
                <p className="text-sm text-ink-2">
                  The agent keeps working on FlyGate&apos;s server. When it holds a seat it emails {trip.emailMasked} a link to review it. Nothing is paid until you approve.
                </p>
              </div>
            </Card>
          )}

          {trip.status === "held" && !held && (
            <Card className="space-y-3 p-6">
              <p className="inline-flex items-center gap-2 text-lg font-bold text-ink">
                <Mail className="size-5 text-brand" /> Check your email
              </p>
              <p className="text-sm text-ink-2">
                {trip.mail?.sent === false
                  ? `The agent held a seat, but the email to ${trip.emailMasked} was not sent (${trip.mail.reason}).`
                  : `The agent held a seat and emailed ${trip.emailMasked}. Open the link in that email to see the flight and approve it.`}
              </p>
              {trip.reviewUrl && (
                <p className="rounded-xl border border-warn/30 bg-warn-50 p-3 text-sm text-ink">
                  Dev only, because no email could be sent:{" "}
                  <a href={trip.reviewUrl} className="font-bold text-brand hover:underline">
                    open the review link
                  </a>
                </p>
              )}
            </Card>
          )}

          {(trip.status === "no_match" || trip.status === "failed" || trip.status === "expired") && (
            <Card className="space-y-3 p-6">
              <p className="font-bold text-ink">{trip.status === "expired" ? "The hold lapsed before it was approved." : (trip.error ?? "The agent held nothing.")}</p>
              <p className="text-sm text-ink-2">Nothing was paid and nothing was signed. The agent&apos;s log on the right shows what it checked.</p>
              <Link href="/" className="inline-flex font-bold text-brand hover:underline">
                Start a new trip →
              </Link>
            </Card>
          )}

          {held && (
            <>
              <FlightCard offer={held.offer} verdict={checkOffer(held.offer, m)} checked picked pickReason="Held for you, not paid" />

              <Card className="overflow-hidden">
                <div className="grid gap-4 p-6 sm:grid-cols-3">
                  <div>
                    <p className="text-xs text-muted">Price</p>
                    <p className="tabular text-2xl font-bold text-brand">{usd(held.offer.priceUsd)}</p>
                    <p className="text-xs text-muted">{held.offer.price ? `${held.offer.price.amount} ${held.offer.price.currency} at Duffel` : ""}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Held until</p>
                    <p className="inline-flex items-center gap-1.5 font-bold text-ink">
                      <Clock className="size-4 text-brand" /> {when(held.payBy)}
                    </p>
                    <p className="text-xs text-muted">{left ? `${left} left to approve` : "lapsed"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Traveler</p>
                    <p className="font-bold text-ink">{held.passengerName}</p>
                    <p className="text-xs text-muted">{held.priceGuaranteedUntil ? `Price guaranteed until ${when(held.priceGuaranteedUntil)}` : "Price not guaranteed: checked again before paying"}</p>
                  </div>
                </div>
                <div className="border-t border-line px-6 py-4">
                  <p className="mb-2 text-sm font-bold text-ink">Approving signs {mandateRules(held.mandate).length} on-chain rules for this flight only</p>
                  <ul className="flex flex-wrap gap-2 text-xs text-ink-2">
                    {mandateRules(held.mandate).map((r) => (
                      <li key={r.key} className="rounded-full border border-line bg-surface px-2.5 py-1">
                        {r.says}
                      </li>
                    ))}
                  </ul>
                </div>
              </Card>
            </>
          )}
        </main>

        <aside className="space-y-4 lg:sticky lg:top-32 lg:self-start">
          {held && trip.status === "held" && (
            <Card className="space-y-4 p-6">
              <h2 className="text-lg font-bold text-ink">Buy this flight?</h2>
              <ol className="space-y-3 text-sm">
                {[`Deposit ${usd(held.offer.priceUsd)} of QOR into FlightEscrow`, "The agent may spend it on this flight only", "The airline is paid only after the ticket is issued"].map((t, i) => (
                  <li key={t} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand">{i + 1}</span>
                    {t}
                  </li>
                ))}
              </ol>
              <p className="flex items-start gap-2 rounded-xl bg-pq-50 p-3 text-xs text-pq">
                <ShieldCheck className="size-4 shrink-0" />
                You sign in your own QoreX wallet, on a computer that has it. This link alone can&apos;t spend anything.
              </p>
              {sameBooking ? (
                <PrimaryButton className="w-full" onClick={() => router.push(sameBooking.status === "succeeded" ? "/ticket" : "/checkout")}>
                  Continue to checkout <ArrowRight className="size-5" />
                </PrimaryButton>
              ) : (
                <PrimaryButton className="w-full py-4" disabled={!left || otherInEscrow} onClick={approve}>
                  Approve &amp; pay with QoreX <ArrowRight className="size-5" />
                </PrimaryButton>
              )}
              {otherInEscrow && <p className="text-center text-xs text-block">Another booking still holds QOR in escrow; finish it on Checkout first.</p>}
              <p className="text-center text-xs text-muted">Do nothing and the hold lapses. Nothing is spent.</p>
            </Card>
          )}
          {trip.status === "paid" && (
            <Card className="space-y-3 p-6">
              <p className="inline-flex items-center gap-2 text-lg font-bold text-pass">
                <Ticket className="size-5" /> Ticketed{trip.bookingReference ? ` · ${trip.bookingReference}` : ""}
              </p>
              <Link href="/ticket" className="font-bold text-brand hover:underline">
                View ticket →
              </Link>
            </Card>
          )}
          <AgentFeed items={trip.feed} busy={busy} />
          <p className="px-1 text-xs text-muted">Offers and holds come from Duffel test mode; no real ticket is issued.</p>
        </aside>
      </div>
    </>
  );
}
