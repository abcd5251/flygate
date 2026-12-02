import Link from "next/link";
import { Lock } from "lucide-react";
import type { Booking } from "@/lib/types";
import { Card, HashText } from "./ui";

/** Shown instead of starting a new trip or booking while one still holds QOR in FlightEscrow. */
export function HeldBookingNotice({ booking }: { booking: Booking }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 border-warn p-5">
      <p className="flex flex-wrap items-center gap-1 text-sm text-ink">
        <Lock className="size-4 text-warn" />
        {booking.offer.flightNo} still holds {booking.priceQor ?? "?"} QOR of your budget in FlightEscrow
        {booking.bookingId && (
          <>
            {" "}
            (booking <HashText value={booking.bookingId} head={10} tail={6} />)
          </>
        )}
        . Finish it on Checkout, or wait for its refund after the ticket window, before the agent books again.
      </p>
      <Link href="/checkout" className="font-bold text-brand hover:underline">
        Go to checkout →
      </Link>
    </Card>
  );
}
