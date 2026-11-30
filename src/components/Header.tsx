"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type AppState, useApp } from "@/lib/store";
import { cx } from "./ui";
import { WalletButton } from "./WalletButton";

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-8 drop-shadow-[0_0_12px_rgba(215,255,58,0.45)]" aria-hidden>
        <rect width="32" height="32" rx="9" fill={light ? "#ffffff" : "#d7ff3a"} />
        <path d="M7 26V14a9 9 0 0 1 18 0v12" fill="none" stroke={light ? "#05070c" : "#05070c"} strokeWidth="2.4" strokeLinecap="round" />
        <path
          d="M22 18 L18 16.8 L15.8 13 L14.5 13 L15.6 16.4 L12.6 16.1 L11.8 15 L10.9 15 L11.4 18 L10.9 21 L11.8 21 L12.6 19.9 L15.6 19.6 L14.5 23 L15.8 23 L18 19.2 Z"
          fill="#05070c"
        />
      </svg>
      <span className={cx("font-display text-xl font-bold tracking-tight", light ? "text-white" : "text-ink")}>
        Fly<span className={light ? "text-white/80" : "text-brand"}>Gate</span>
      </span>
    </span>
  );
}

/** Where "My trip" leads: the furthest step this session has reached. */
function tripHref(state: AppState): string | undefined {
  if (state.booking) return state.booking.status === "succeeded" ? "/ticket" : "/checkout";
  if (state.trip) return state.signed ? "/mandate" : `/trip/${state.trip.id}?t=${encodeURIComponent(state.trip.token)}`;
  return state.tripId ? `/trip/${state.tripId}` : undefined;
}

export function Header() {
  const pathname = usePathname();
  const { state } = useApp();
  const trip = tripHref(state);
  const nav = [{ href: "/", label: "Book" }, ...(trip ? [{ href: trip, label: "My trip" }] : []), { href: "/#how", label: "How it works" }];

  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-canvas/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-6 px-4 lg:px-8">
        <Link href="/" aria-label="FlyGate home">
          <Logo />
        </Link>
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
          {nav.map((n) => (
            <Link
              key={n.label}
              href={n.href}
              className={cx(
                "rounded-lg px-3 py-2 text-sm font-medium transition",
                pathname === n.href ? "bg-brand-50 text-brand" : "text-ink-2 hover:bg-white/5 hover:text-ink",
              )}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span
            className="hidden items-center gap-2 rounded-full border border-line bg-surface/60 px-3 py-1.5 font-mono text-[11px] tracking-wider text-ink-2 uppercase sm:inline-flex"
            title="Every booking step is a transaction on the QoreChain diana testnet"
          >
            <span className="size-2 animate-pulse rounded-full bg-pass shadow-[0_0_8px_var(--color-pass)]" />
            diana testnet
          </span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
