import Link from "next/link";
import { CHAIN } from "@/lib/chain";
import { QOREX_INSTALL_URL } from "@/lib/qorex";
import { Logo } from "./Header";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-white/5 bg-canvas/60">
      <div className="mx-auto grid max-w-[1440px] gap-8 px-4 py-10 text-sm md:grid-cols-[1.4fr_1fr_1fr] lg:px-8">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-sm text-ink-2">An AI agent books your flight. Rules you sign in your own wallet cap every dollar it can spend.</p>
        </div>
        <nav aria-label="Footer" className="space-y-2">
          <p className="font-mono text-[11px] tracking-[0.18em] text-muted uppercase">Product</p>
          <Link href="/" className="block text-ink-2 hover:text-ink">
            Book a flight
          </Link>
          <Link href="/#how" className="block text-ink-2 hover:text-ink">
            How it works
          </Link>
          <a href={QOREX_INSTALL_URL} target="_blank" rel="noopener noreferrer" className="block text-ink-2 hover:text-ink">
            Get the QoreX wallet
          </a>
          <a href={CHAIN.explorer} target="_blank" rel="noopener noreferrer" className="block text-ink-2 hover:text-ink">
            QoreChain explorer
          </a>
        </nav>
        <div className="space-y-2">
          <p className="font-mono text-[11px] tracking-[0.18em] text-muted uppercase">Network</p>
          <p className="text-ink-2">
            FlyGate runs on the {CHAIN.name} testnet. Testnet QOR has no monetary value. Fares come from the Duffel sandbox, so no real airline ticket is
            issued.
          </p>
        </div>
      </div>
    </footer>
  );
}
