# FlyGate

An AI agent books flights for you, and every payment is limited by on-chain rules. You enter your trip and your email. The agent compares prices in the background and holds a seat for free with a Duffel hold order. Then it emails you. You click the link in the email to see the ticket, and sign a one-time authorization for this ticket only with your own QoreX wallet. Only then is money spent (ADR-0005). The money is locked in a contract first, and it is released only after the merchant pays and issues the ticket. The authorization and the quote are signed with ML-DSA-87, and traveler data is encrypted to the merchant with ML-KEM-1024.

The signatures, the encryption, and the gate rules are real. The on-chain steps are real transactions on the QoreChain diana testnet. Flight offers, holds (hold orders), payments, and booking references all come from Duffel test mode (ADR-0004, ADR-0005), so no real tickets are issued. [docs/FLOW.md](docs/FLOW.md) lists what is real and what is simulated.

## Run

```bash
pnpm install
pnpm dev --port 3100
```

Open http://localhost:3100. The whole UI is in English.

Copy the variables from `.env.example` into `.env.local`. The agent needs `DUFFEL_TEST_TOKEN` to search flights (Duffel dashboard → Developer test mode → Access tokens; it starts with `duffel_test_`). If it is not set, pressing Start agent on the home page shows an error right away. It does not fall back to fake data. Sending email needs `RESEND_API_KEY`. If it is not set, no email is sent, and the trip page shows the approval link directly. The background job runs inside the Next.js server process, and its state is stored in `.data/`. So you must use a long-running server such as `pnpm dev` or `pnpm start`. Serverless is not supported. `pnpm duffel:search` runs one real search with your token as a test.

> ⚠️ **Removed**: The Demo console (switch scenarios, change speed, jump to a page, reset) was removed in c2dfc35 (launch build). The Fare jumps and Booking fails scenarios were removed in #33.

## Pages

| Path | Page |
|---|---|
| `/` | Home: one sentence is parsed into trip details. Enter your email and traveler details (encrypted to the merchant with ML-KEM-1024) and press Start agent. No signing, no payment |
| `/trip/[id]` | Progress while the agent searches, passes the gate, and holds a seat. The held ticket and Approve & pay are visible only with the `?t=` link from the email |
| `/mandate` | Approval: sign one transaction with your own QoreX wallet. It deposits the price of this ticket and opens a mandate for this ticket only (ADR-0003, ADR-0005). You can also close the mandate to get your balance back |
| `/search` | Removed, redirects to `/` |
| `/checkout` | Gate run: 8 checks. The "pay the hold order in full" check is a real Duffel payment. If payment fails, `cancel()` refunds right away |
| `/ticket` | E-ticket and 8 verifiable proofs |

## Docs

- [docs/FLOW.md](docs/FLOW.md): overall flow design, state machine, demo click path, real vs. simulated, and the order for connecting real services
- [docs/PITCH.md](docs/PITCH.md): pitch structure, 3-minute video segments, judge Q&A

## Tech

Next.js 16 (App Router), React 19, Tailwind CSS 4, `@noble/post-quantum` (ML-DSA-87, ML-KEM-1024), `lucide-react`.
