"use client";

import { useEffect, useState } from "react";
import { cx } from "./ui";

type Row = { flight: string; route: string; fare: string; status: string; tone: "pass" | "block" | "pq" };

/** What the gate decides, shown as a departure board: allowed bookings clear, everything else is stopped. */
const ROWS: Row[] = [
  { flight: "FG 802", route: "TPE→NRT", fare: "$389", status: "CLEARED", tone: "pass" },
  { flight: "FG 117", route: "TPE→NRT", fare: "$2410", status: "OVER CAP", tone: "block" },
  { flight: "??? 000", route: "TPE→WIRE", fare: "$9999", status: "NOT MERCH", tone: "block" },
  { flight: "FG 455", route: "TPE→HND", fare: "$412", status: "PQ SIGNED", tone: "pq" },
  { flight: "FG 802", route: "TPE→NRT", fare: "$389", status: "DUPLICATE", tone: "block" },
  { flight: "FG 233", route: "TPE→KIX", fare: "$356", status: "CLEARED", tone: "pass" },
];

const TONE = {
  pass: "text-pass",
  block: "text-block",
  pq: "text-pq",
} as const;

function Flaps({ text, className, delay = 0 }: { text: string; className?: string; delay?: number }) {
  return (
    <span className={cx("gap-[2px]", className ?? "inline-flex")}>
      {Array.from(text).map((ch, i) => (
        <span key={`${text}-${i}`} className="flap h-6 w-[0.85rem] rounded-[3px] font-mono text-[11px] font-semibold sm:h-8 sm:w-5 sm:text-sm">
          <span className="animate-flap" style={{ animationDelay: `${delay + i * 28}ms` }}>
            {ch === " " ? " " : ch}
          </span>
        </span>
      ))}
    </span>
  );
}

export function DepartureBoard() {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setOffset((o) => (o + 1) % ROWS.length), 2600);
    return () => clearInterval(t);
  }, []);
  const visible = [0, 1, 2, 3].map((i) => ROWS[(offset + i) % ROWS.length]);

  return (
    <div className="glow-border overflow-hidden rounded-2xl bg-black/60 p-3 text-left shadow-card backdrop-blur sm:p-4" aria-label="Gate decisions" role="img">
      <div className="mb-2 flex items-center justify-between px-1 font-mono text-[10px] tracking-[0.2em] text-muted uppercase">
        <span>Flight · Route · Fare</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 animate-pulse rounded-full bg-brand" /> Gate status
        </span>
      </div>
      <ul className="space-y-1.5">
        {visible.map((r, i) => (
          <li key={`${offset}-${i}`} className="flex items-center gap-2 overflow-hidden whitespace-nowrap sm:gap-3">
            <Flaps text={r.flight.padEnd(7)} className="inline-flex text-ink" delay={i * 80} />
            <Flaps text={r.route.padEnd(8)} className="hidden text-ink-2 md:inline-flex" delay={i * 80 + 120} />
            <Flaps text={r.fare.padStart(5)} className="hidden text-brand sm:inline-flex" delay={i * 80 + 200} />
            <Flaps text={r.status.padEnd(9)} className={cx("ml-auto inline-flex", TONE[r.tone])} delay={i * 80 + 300} />
          </li>
        ))}
      </ul>
    </div>
  );
}
