"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeftRight, ArrowRight, CalendarDays, KeyRound, Lock, Mail, ShieldCheck, Sparkles, Ticket, User } from "lucide-react";
import { DepartureBoard } from "@/components/DepartureBoard";
import { Card, GhostButton, Pill, PrimaryButton } from "@/components/ui";
import { CABIN_LABEL, EXAMPLE_INTENT, formatDateLong, mandateRules, parseIntent, PLACES } from "@/lib/mandate";
import { heldInEscrow } from "@/lib/booking";
import { sealPassenger } from "@/lib/pq";
import { useApp } from "@/lib/store";
import { merchantKemKey, startTrip } from "@/lib/trips";
import type { Cabin, Mandate, PassengerInput } from "@/lib/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;


function dayBefore(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return `${d.toISOString().slice(0, 10)}T23:59:00+08:00`;
}

export default function HomePage() {
  const router = useRouter();
  const { state, update } = useApp();
  const m = state.draft;
  const p = state.passengerInput;
  const [chips, setChips] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // A booking whose QOR FlightEscrow still holds must settle before a new trip starts.
  const locked = heldInEscrow(state.booking) || starting;
  const rules = mandateRules(m);
  const ready = EMAIL_RE.test(state.email.trim()) && [p.surname, p.givenName, p.bornOn, p.gender, p.phone, p.passportNo, p.nationality].every((v) => v.trim().length > 0);

  function setPassenger(patch: Partial<PassengerInput>) {
    update((s) => ({ ...s, passengerInput: { ...s.passengerInput, ...patch } }));
  }

  /**
   * Seal the traveler to the merchant's ML-KEM-1024 key and start the agent. Nothing is signed
   * or paid: the agent searches and holds a seat in the background, then emails a review link.
   */
  async function start() {
    setError(undefined);
    setStarting(true);
    try {
      const key = await merchantKemKey();
      if (!key.ok) throw new Error(key.reason);
      const s = await sealPassenger(state.passengerInput, key.publicKey);
      const r = await startTrip({ mandate: { ...m, maxTickets: 1, passengers: 1 }, email: state.email.trim(), passenger: s.sealed });
      if (!r.ok) throw new Error(r.reason);
      update((st) => ({
        ...st,
        tripId: r.id,
        trip: undefined,
        signed: undefined,
        booking: st.booking && heldInEscrow(st.booking) ? st.booking : undefined,
        passenger: {
          displayName: `${st.passengerInput.surname.toUpperCase()} / ${st.passengerInput.givenName.toUpperCase()}`,
          passportMasked: `${st.passengerInput.passportNo.slice(0, 2)}•••••${st.passengerInput.passportNo.slice(-2)}`,
          kemCiphertextBytes: s.kemCiphertextBytes,
          aesCiphertextBytes: s.aesCiphertextBytes,
          preview: s.preview,
        },
      }));
      router.push(`/trip/${r.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStarting(false);
    }
  }

  function patch(p: Partial<Mandate>) {
    update((s) => ({ ...s, draft: { ...s.draft, ...p } }));
  }

  function runParse() {
    const text = state.intentText || EXAMPLE_INTENT;
    update((s) => ({ ...s, intentText: text }));
    const { patch: p, chips: c } = parseIntent(text);
    patch(p);
    setChips(c);
  }

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-6 lg:px-8">
      <main className="min-w-0 space-y-12 pb-12">
        <section className="hero-band relative overflow-hidden rounded-3xl px-5 pt-10 pb-52 text-center md:px-10 md:pt-14">
          <HeroDecor />
          <p className="relative mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 font-mono text-[11px] tracking-[0.18em] text-ink-2 uppercase backdrop-blur">
            <span className="size-1.5 animate-pulse rounded-full bg-pass shadow-[0_0_8px_var(--color-pass)]" />
            QoreChain diana · ML-DSA-87 · escrow on-chain
          </p>
          <h1 className="relative mx-auto mt-6 max-w-4xl text-4xl leading-[1.02] font-bold tracking-tight text-balance text-ink md:text-7xl">
            AI books your flight.
            <br />
            <span className="text-signal">It can&apos;t overspend.</span>
          </h1>
          <p className="relative mx-auto mt-5 max-w-2xl text-base text-pretty text-ink-2 md:text-lg">
            Tell the agent your trip. It hunts fares in the background and holds a seat for free. You approve the exact
            flight by email and one wallet signature; nothing is spent before that, and never more than you approved.
          </p>
          <ul className="relative mx-auto mt-6 flex max-w-3xl flex-wrap items-center justify-center gap-2 text-sm">
            {[
              { icon: Mail, text: "Approve by email" },
              { icon: KeyRound, text: "Pay only what you sign" },
              { icon: Ticket, text: "Pay only when ticketed" },
              { icon: ShieldCheck, text: "Quantum-safe signatures" },
            ].map(({ icon: Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-ink">
                <Icon className="size-4 text-brand" /> {text}
              </li>
            ))}
          </ul>
          <div className="relative mx-auto mt-9 max-w-3xl">
            <DepartureBoard />
          </div>
        </section>

        <Card className="glow-border relative mx-auto -mt-44 max-w-5xl bg-surface/90 p-0 backdrop-blur-xl">
          <h2 className="sr-only">Plan your trip</h2>
          <div className="space-y-5 p-5 pt-7 md:p-7 md:pt-8">
            <div>
              <label htmlFor="intent" className="mb-2 block text-sm font-bold text-ink">
                Tell FlyGate what you need
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex flex-1 items-center gap-2 rounded-xl border border-line bg-canvas px-3 focus-within:border-brand focus-within:bg-surface-2">
                  <Sparkles className="size-5 shrink-0 text-brand" />
                  <input
                    id="intent"
                    value={state.intentText}
                    disabled={locked}
                    onChange={(e) => update((s) => ({ ...s, intentText: e.target.value }))}
                    onKeyDown={(e) => e.key === "Enter" && runParse()}
                    placeholder={EXAMPLE_INTENT}
                    className="w-full bg-transparent py-3 text-base text-ink outline-none placeholder:text-muted"
                  />
                </div>
                <GhostButton disabled={locked} onClick={runParse}>
                  <Sparkles className="size-4" /> Parse
                </GhostButton>
              </div>
              {chips.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {chips.map((c) => (
                    <Pill key={c} tone="brand" className="animate-pop">
                      {c}
                    </Pill>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-5 text-sm">
              <span className="inline-flex items-center gap-2 font-medium text-ink">
                <span className="grid size-4 place-items-center rounded-full border-2 border-brand">
                  <span className="size-1.5 rounded-full bg-brand" />
                </span>
                One-way
              </span>
              <label className="inline-flex cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" className="size-4 accent-brand" checked={m.directOnly} disabled={locked} onChange={(e) => patch({ directOnly: e.target.checked })} />
                Nonstop only
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[1fr_auto_1fr_1.4fr_1fr]">
              <Field label="From">
                <select aria-label="From" disabled={locked} value={m.origin.code} onChange={(e) => patch({ origin: PLACES[e.target.value] })} className="w-full bg-transparent font-bold text-ink outline-none">
                  {Object.values(PLACES).map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.city} ({p.code})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted">{m.origin.airportName}</p>
              </Field>
              <button
                type="button"
                onClick={() => patch({ origin: m.destination, destination: m.origin })}
                disabled={locked}
                aria-label="Swap origin and destination"
                className="mx-auto hidden size-10 place-items-center self-center rounded-full border border-line bg-surface text-brand hover:bg-brand-50 disabled:text-muted xl:grid"
              >
                <ArrowLeftRight className="size-4" />
              </button>
              <Field label="To">
                <select aria-label="To" disabled={locked} value={m.destination.code} onChange={(e) => patch({ destination: PLACES[e.target.value] })} className="w-full bg-transparent font-bold text-ink outline-none">
                  {Object.values(PLACES).map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.city} ({p.code})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted">
                  {m.destination.airportName} · {m.destination.airports.join("/")}
                </p>
              </Field>
              <Field label="Depart between" icon={<CalendarDays className="size-4" />}>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label="Earliest departure"
                    disabled={locked}
                    value={m.departFrom}
                    onChange={(e) => e.target.value && patch({ departFrom: e.target.value, expiresAt: dayBefore(e.target.value) })}
                    className="w-full min-w-0 bg-transparent text-sm font-bold text-ink outline-none"
                  />
                  <span className="text-muted">—</span>
                  <input
                    type="date"
                    aria-label="Latest departure"
                    disabled={locked}
                    min={m.departFrom}
                    value={m.departTo}
                    onChange={(e) => e.target.value && patch({ departTo: e.target.value })}
                    className="w-full min-w-0 bg-transparent text-sm font-bold text-ink outline-none"
                  />
                </div>
                <p className="text-xs text-muted">From {formatDateLong(m.departFrom)}</p>
              </Field>
              <Field label="Traveler · Cabin" icon={<User className="size-4" />}>
                <select aria-label="Cabin" disabled={locked} value={m.cabin} onChange={(e) => patch({ cabin: e.target.value as Cabin })} className="w-full bg-transparent font-bold text-ink outline-none">
                  {(Object.keys(CABIN_LABEL) as Cabin[]).map((c) => (
                    <option key={c} value={c}>
                      1 adult · {CABIN_LABEL[c]}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted">1 traveler per booking</p>
              </Field>
            </div>

            <div className="grid gap-3 rounded-2xl border border-brand-100 bg-brand-50/60 p-4 sm:grid-cols-2 xl:grid-cols-[auto_1fr_1fr_1.2fr] xl:items-center">
              <p className="inline-flex items-center gap-2 text-sm font-bold whitespace-nowrap text-brand">
                <ShieldCheck className="size-5" /> Gate rules
              </p>
              <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                <span className="text-sm whitespace-nowrap text-muted">Max fare</span>
                <span className="font-bold text-ink">US$</span>
                <input
                  type="number"
                  min={50}
                  step={10}
                  disabled={locked}
                  value={m.maxFareUsd}
                  onChange={(e) => patch({ maxFareUsd: Math.max(0, Number(e.target.value) || 0) })}
                  className="tabular w-full min-w-0 bg-transparent text-lg font-bold text-ink outline-none"
                  aria-label="Max fare in US dollars"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
                <span className="text-sm text-ink">Refundable only</span>
                <input type="checkbox" className="size-5 accent-brand" disabled={locked} checked={m.refundableOnly} onChange={(e) => patch({ refundableOnly: e.target.checked })} />
              </label>
              <div className="rounded-xl border border-line bg-surface px-3 py-2">
                <p className="text-xs text-muted">Payment</p>
                <p className="font-bold text-ink">Nothing until you approve</p>
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-2 text-sm font-bold text-ink">
                  <User className="size-4 text-brand" /> Traveler and email
                </p>
                <span className="inline-flex items-center gap-1.5 text-xs text-pq">
                  <Lock className="size-3.5" /> Sealed to the merchant with ML-KEM-1024. The agent never sees it.
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <TextField label="Email for the review link" type="email" placeholder="you@gmail.com" value={state.email} disabled={locked} onChange={(v) => update((s) => ({ ...s, email: v }))} wide />
                <TextField label="Surname" placeholder="As in passport" value={p.surname} disabled={locked} onChange={(v) => setPassenger({ surname: v.toUpperCase() })} />
                <TextField label="Given name" placeholder="As in passport" value={p.givenName} disabled={locked} onChange={(v) => setPassenger({ givenName: v.toUpperCase() })} />
                <TextField label="Date of birth" type="date" value={p.bornOn} disabled={locked} onChange={(v) => setPassenger({ bornOn: v })} />
                <label className="block min-w-0 rounded-xl border border-line px-4 py-2 focus-within:border-brand">
                  <span className="block text-xs text-muted">Gender (as in passport)</span>
                  <select value={p.gender} disabled={locked} onChange={(e) => setPassenger({ gender: e.target.value as PassengerInput["gender"] })} className="w-full bg-transparent font-bold text-ink outline-none">
                    <option value="">Choose</option>
                    <option value="f">Female</option>
                    <option value="m">Male</option>
                  </select>
                </label>
                <TextField label="Phone" type="tel" placeholder="+886912345678" value={p.phone} disabled={locked} onChange={(v) => setPassenger({ phone: v })} />
                <TextField label="Passport no." placeholder="e.g. 312345678" value={p.passportNo} disabled={locked} onChange={(v) => setPassenger({ passportNo: v })} />
                <TextField label="Nationality" placeholder="e.g. TWN" value={p.nationality} disabled={locked} onChange={(v) => setPassenger({ nationality: v.toUpperCase() })} />
              </div>
            </div>

            <div className="flex flex-col items-stretch justify-between gap-4 md:flex-row md:items-center">
              <p className="text-sm text-ink-2">
                {heldInEscrow(state.booking) ? (
                  <>
                    A booking still holds QOR in escrow.{" "}
                    <Link href="/checkout" className="font-bold text-brand hover:underline">
                      Finish it on Checkout
                    </Link>{" "}
                    before starting a new trip.
                  </>
                ) : error ? (
                  <span className="text-block">{error}</span>
                ) : (
                  <>
                    The agent holds a seat for free and emails you. Approving it turns these into <b className="text-ink">{rules.length} on-chain rules</b> for that one flight.
                  </>
                )}
              </p>
              <PrimaryButton onClick={start} disabled={locked || !ready} className="px-10 py-4 text-lg">
                {starting ? "Starting the agent…" : "Start agent"} <ArrowRight className="size-5" />
              </PrimaryButton>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-b-2xl border-t border-line bg-canvas/60 px-5 py-3 text-xs text-ink-2 md:px-7">
            <span className="font-bold text-ink">On-chain rules:</span>
            {rules.map((r) => (
              <span key={r.key} className="rounded-full border border-line bg-surface px-2.5 py-1">
                {r.says}
              </span>
            ))}
          </div>
        </Card>

        {state.tripId && (
          <Card className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-center gap-4">
              <span className="grid size-12 place-items-center rounded-xl bg-brand-50 text-brand">
                <Sparkles className="size-6" />
              </span>
              <div>
                <p className="font-bold text-ink">Your last trip</p>
                <p className="text-sm text-muted">See what the agent found, or open the link in its email.</p>
              </div>
            </div>
            <Link
              href={state.booking ? (state.booking.status === "succeeded" ? "/ticket" : "/checkout") : state.trip ? `/trip/${state.trip.id}?t=${encodeURIComponent(state.trip.token)}` : `/trip/${state.tripId}`}
              className="font-bold text-brand hover:underline"
            >
              Continue →
            </Link>
          </Card>
        )}

        <HowItWorks />
      </main>
    </div>
  );
}

function TextField({ label, value, onChange, placeholder, type = "text", disabled, wide }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; disabled?: boolean; wide?: boolean }) {
  return (
    <label className={`block min-w-0 rounded-xl border border-line px-4 py-2 focus-within:border-brand ${wide ? "sm:col-span-2 xl:col-span-1" : ""}`}>
      <span className="block text-xs text-muted">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-transparent font-bold text-ink outline-none placeholder:font-normal placeholder:text-muted"
      />
    </label>
  );
}

function Field({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line px-4 py-2.5 focus-within:border-brand">
      <p className="mb-0.5 inline-flex items-center gap-1 text-xs text-muted">
        {icon}
        {label}
      </p>
      {children}
    </div>
  );
}

function HeroDecor() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 600" preserveAspectRatio="none">
        <defs>
          <linearGradient id="route" x1="0" x2="1">
            <stop offset="0" stopColor="#a78bfa" stopOpacity="0" />
            <stop offset="0.5" stopColor="#d7ff3a" stopOpacity="0.8" />
            <stop offset="1" stopColor="#38e1ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="animate-dash" d="M-20 420 C 220 200, 460 380, 640 220 S 960 120, 1040 60" fill="none" stroke="url(#route)" strokeWidth="1.5" strokeDasharray="4 12" />
        <path d="M-20 520 C 260 360, 520 520, 760 340 S 980 260, 1040 230" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      </svg>
      <div className="absolute top-1/2 left-1/2 size-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.04]" />
      <div className="absolute top-1/2 left-1/2 size-[600px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.05]" />
      <div className="absolute top-1/2 left-1/2 size-[900px] -translate-x-1/2 -translate-y-1/2 animate-sweep rounded-full bg-[conic-gradient(from_0deg,transparent_0deg,rgba(215,255,58,0.10)_40deg,transparent_60deg)]" />
    </div>
  );
}

function HowItWorks() {
  const steps = [
    { title: "The agent holds a seat", body: "It searches in the background, the gate blocks anything outside your rules, and it holds the best flight for free.", icon: Sparkles },
    { title: "You approve by email", body: "Open the link, check the flight, and sign once in QoreX: exactly this flight, at most this price.", icon: Mail },
    { title: "Pay on ticket", body: "Money waits in escrow until the ticket is issued. If the airline can't ticket it, it comes straight back.", icon: Ticket },
  ];
  return (
    <section id="how" className="mx-auto max-w-5xl scroll-mt-28">
      <p className="mb-2 font-mono text-xs tracking-[0.2em] text-brand uppercase">{"// How it works"}</p>
      <h2 className="mb-6 text-3xl font-bold tracking-tight text-ink md:text-4xl">Three steps. One signature. Nothing spent until you approve.</h2>
      <ol className="grid gap-4 md:grid-cols-3">
        {steps.map((s, i) => {
          const Icon = s.icon;
          return (
            <li key={s.title} className="group relative overflow-hidden rounded-2xl border border-line bg-surface/80 p-6 transition hover:-translate-y-0.5 hover:border-brand/40">
              <span className="absolute -top-6 -right-2 font-display text-8xl font-bold text-white/[0.03] transition group-hover:text-brand/10">0{i + 1}</span>
              <div className="mb-4 flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl border border-brand/30 bg-brand-50 text-brand">
                  <Icon className="size-5" />
                </span>
                <span className="font-mono text-xs text-muted">STEP 0{i + 1}</span>
              </div>
              <p className="mb-1 font-bold text-ink">{s.title}</p>
              <p className="text-sm leading-relaxed text-ink-2">{s.body}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
