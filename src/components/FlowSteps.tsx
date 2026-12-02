import { Check } from "lucide-react";
import { cx } from "./ui";

const STEPS = [
  { key: "trip", label: "Trip" },
  { key: "hold", label: "Agent holds" },
  { key: "sign", label: "Approve" },
  { key: "gate", label: "Gate check" },
  { key: "ticket", label: "Ticket" },
];

/** Where the booking stands. Progress only: the flow moves on when each step is done. */
export function FlowSteps({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm" aria-label="Booking steps">
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.key} className="flex items-center gap-2">
            <span
              aria-current={active ? "step" : undefined}
              className={cx(
                "inline-flex items-center gap-2 rounded-full px-3 py-1",
                active && "bg-surface font-bold text-brand",
                done && "text-white",
                !active && !done && "text-white/50",
              )}
            >
              <span
                className={cx(
                  "grid size-5 place-items-center rounded-full text-[11px] font-bold",
                  active && "bg-brand text-on-brand",
                  done && "bg-surface text-brand",
                  !active && !done && "border border-white/50",
                )}
              >
                {done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              {s.label}
            </span>
            {i < STEPS.length - 1 && <span className="h-px w-6 bg-white/40" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
