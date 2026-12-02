# FlyGate flow

How a trip moves from one sentence to a paid ticket, what each screen shows, what is real, and what we measured on the QoreChain diana testnet. For the short version, see the [README](../README.md).

## Goal

In three minutes, a judge should see three things:

1. The agent really finds and holds a flight for you, in the background.
2. You approve one exact fare, and the chain makes sure nothing more is spent.
3. Even a leaked agent key or a future quantum computer can't move the money anywhere else.

## Design principles

| Principle | How |
|---|---|
| **AI finds, code decides** | The agent parses the request and ranks fares. A fixed rule gate (`src/lib/gate.ts`) decides what may be bought, and the contract repeats the same rules on-chain. |
| **No money before you see the flight** | The agent holds the seat for free (a Duffel hold order). The owner deposits only after seeing the exact fare, and only that amount. |
| **One signature, narrowest authority** | The owner's single QoreX transaction opens a mandate for one ticket: cap = price, that route, day, cabin and refund rule. |
| **Pay only on proof** | Money waits in `FlightEscrow` and is released only against a merchant ticket proof signed with ML-DSA-87 and verified on-chain. |
| **Every failure ends with the money safe** | A higher fare is refused before `book()`, a failed payment is refunded by `cancel()`, and a missed ticket window is refunded by `refund()`. |
| **Show what is real** | Every chain step links to the explorer, and labels follow the data's source (CODING_STANDARDS). |

## Screens

| Path | Screen | What it shows |
|---|---|---|
| `/` | Plan a trip | One sentence ("Taipei to Tokyo, Dec 20, economy, refundable, max $400") becomes rule chips. Email and traveler fields; the traveler is sealed with ML-KEM-1024 in the browser. **Start agent** needs no wallet and no payment. |
| `/trip/[id]` | Agent progress | Live feed: search, gate results (passed / blocked with reasons), the pick and why, the hold. With the signed `?t=` link from the email it also shows the held flight, the hold countdown, the narrowed rules and **Approve & pay**. |
| `/mandate` | Approve | The mandate for this fare only, as a boarding pass. One QoreX transaction: deposit + `openMandate`. The owner can also close the mandate to take a balance back. |
| `/checkout` | Gate run | Eight steps: merchant signs the quote (ML-DSA-87) → contract verifies (`pqcVerify`) → mandate rules → `book()` locks funds → merchant pays the held order → booking reference → contract verifies the ticket proof → escrow pays the merchant. |
| `/ticket` | E-ticket | Booking reference and every proof with its explorer link. |
| `/search` | (old) | Redirects to `/`. |

## Flow

```mermaid
sequenceDiagram
    actor O as Owner (QoreX wallet)
    participant W as Trip worker (server)
    participant G as Gate (rules)
    participant M as Merchant (server)
    participant D as Duffel test mode
    participant C as FlightEscrow (diana)

    O->>W: POST /api/trips: request + email + traveler sealed with ML-KEM-1024
    W->>D: Search offers, one call per day (up to 7 days)
    W->>G: Check every offer: fare, refund, cabin, date, route, stops
    G-->>W: Passed / blocked with reasons
    W->>W: Rank, pick; holdable offers only, price guarantee first
    W->>M: Open the traveler (ML-KEM-1024), only now
    M->>D: Create hold order (type: hold, no payment)
    W-->>O: Email (Resend): signed review link, valid until the hold lapses
    O->>C: One QoreX tx: MsgSend deposit + MsgCrossVMCall openMandate
    M->>D: Re-read the order (price, deadline)
    M-->>W: Quote signed with ML-DSA-87
    W->>C: book(): pqcVerify, pqcKeyStatus, mandate rules, lock funds
    M->>D: Pay the order (POST /air/payments)
    D-->>M: Booking reference
    M->>C: confirmTicket(): ticket proof signed with ML-DSA-87
    C->>M: Release funds after pqcVerify
```

Failure branches:

- **Fare rose after the hold:** the merchant refuses before `book()`. No money moved; the owner can `closeMandate` to take the deposit back.
- **Duffel refuses the payment:** the funds are already locked, so the merchant signs a cancel proof and `cancel()` returns them to the owner's budget at once. Payments are never retried.
- **No ticket proof in time:** after the ticket window anyone can call `refund()` (`pnpm live:sweep`), and the money goes to the owner.
- **The owner never approves:** the hold lapses at `payment_required_by`, and the trip becomes `expired`. Nothing was spent.

## State machines

Trip (stored on the server in `.data/trips.json`):

```
searching ──no match──▶ no_match (email: why every offer was blocked)
    │
    ▼
 holding ──Duffel refuses──▶ next holdable offer (up to 3) ──all refused──▶ failed
    │
    ▼
  held ──email──▶ waiting for the owner ──hold lapses──▶ expired
    │
    ▼  owner signs, checkout pays the order
  paid
```

Booking (checkout, idempotent per step):

```
quote ─▶ verify ─▶ rules ──fail──▶ blocked (money untouched)
                     │
                     ▼
                   lock (book) ─▶ order (pay) ──fail──▶ cancel() → refunded
                                     │
                                     ▼
                          ticket ─▶ proof ─▶ release → ticketed
```

## Three-minute demo

| Time | Action | Screen |
|---|---|---|
| 0:00–1:15 | Two slides: the problem, then the solution and flow | slides |
| 1:15–1:35 | Type the sentence, fill in the email and traveler, **Start agent** | `/` |
| 1:35–1:55 | The agent searches, the gate blocks off-brief fares with reasons, the agent picks and holds | `/trip/[id]` |
| 1:55–2:05 | The email arrives; open **Review the held flight** | email → `/trip/[id]?t=…` |
| 2:05–2:30 | **Approve & pay**, then one QoreX signature (deposit + mandate for this fare) | `/mandate` |
| 2:30–2:45 | The eight gate steps tick off, each with an explorer link | `/checkout` |
| 2:45–3:00 | Booking reference and proofs | `/ticket` |

Search and hold take about 10–20 seconds; cut the wait in the recording.

## What is real

| Part | Status |
|---|---|
| ML-DSA-87 signatures (quote, ticket proof, cancel proof) | **Real**, merchant key on the server, verified on-chain by `pqcVerify` |
| ML-KEM-1024 traveler encryption | **Real**, KEM + AES-256-GCM in the browser; merchant key derived from `MERCHANT_MNEMONIC` |
| Gate rules | **Real**, `src/lib/gate.ts`, repeated in the contract |
| Owner signing | **Real QoreX wallet** (`window.qorex.native.signAndBroadcast`) |
| `openMandate`, `book()`, `confirmTicket()`, `cancel()`, `refund()`, `closeMandate()` | **Real diana transactions** |
| Flight offers, hold orders, payments, booking references | **Duffel test mode** (ADR-0004, ADR-0005): real API, sandbox airline content, no real ticket |
| Review email | **Real** (Resend). Without `RESEND_API_KEY` the link is shown on the trip page |
| Intent parsing | Rule-based (`parseIntent`); any parser's output still goes through the same gate |

## Measured on diana

`FlightEscrow`: [`0xb66F174834A082cee16e7BaCC17Cb1305361C186`](https://explore.qore.network/address/0xb66F174834A082cee16e7BaCC17Cb1305361C186) ([deploy tx](https://explore.qore.network/tx/0xe22a7a12677f8debde89ac42a0c735183d0624c21cca73d3259e3d94a59171ab), block 10903033, 2,090,700 gas). `deployments/diana.json` records it and the two earlier deployments it replaced.

All three escrow outcomes ran on an earlier deployment of the same escrow design ([`0xAEF0d6a8…CE10`](https://explore.qore.network/address/0xAEF0d6a8B85A9a95091818c3142B8b065C7fCE10)):

| Outcome | Transactions | Gas |
|---|---|---|
| Ticketed | [book](https://explore.qore.network/tx/0x68557823256ccc7a0b01f8b7814de520ae66998574fec8df5a7d879c823e0a2c) → [confirmTicket](https://explore.qore.network/tx/0xe8050f43da7c493cd40d1dfcf468e5f0d20ee1960912c1ec6d9924790ba5e971) | 351,734 / 238,661 |
| Cancelled (merchant failure proof) | [book](https://explore.qore.network/tx/0x1c3d97028798fdd7d1c59a2b4e618f175d2fe351b0fab2b8e7dc52835f491565) → [cancel](https://explore.qore.network/tx/0x830326a3215b838fcf00ffbdfbfe6a39a8f87d6613c10cfbfcfc208f9eb40717) | 243,690 |
| Expired (ticket window passed) | [book](https://explore.qore.network/tx/0xf73140e3e3c6fb08c14d63710d1702bea8f7b48815ce355b9e96783906db9540) → wait 120 s → [refund](https://explore.qore.network/tx/0x1e17565c5ee8d038c1d76589fbbdc2777aed214bccca00d03f0b85571bca5d95) | 50,112 |

Testnet facts we rely on (measured with `@qorechain/sdk@0.14.0`):

| Item | Measured |
|---|---|
| Block time | About 1.03 s (chain v3.2.6) |
| Public endpoints | `rpc-testnet.qore.host`, `api-testnet.qore.host`, `evm-testnet.qore.host`; rate-limited per IP, so scripts retry reads (never broadcasts) |
| Faucet | `dashboard.qorechain.io/faucet`, manual, 100 QOR per address per 24 h |
| PQC status | REST `GET {rest}/qorechain/pqc/v1/account/{address}`; on the EVM side `pqcKeyStatus` at 0x…0a02 |
| Two EVM addresses per role | The coin-118 account (receives payment, holds the PQC key) and the coin-60 signer (sends EVM transactions). Both come from one mnemonic. |
| Sending an EVM transaction | Needs (1) the sender's ML-DSA-87 key registered with proof of possession and (2) an open `MsgOpenEVMWindow` (blocks, transaction count, value, optional `allowedTargets`). Without them the RPC answers `no usable registered post-quantum key` / `no open EVM authorisation window`. |
| Cross-VM from a wallet | A QoreX `MsgCrossVMCall` reaches the contract with the owner's qor1 address as `msg.sender`. `funds` on the call is refused, so the deposit is a `MsgSend` in the same transaction, claimed by `openMandate` (`pnpm live:probe-crossvm`, ADR-0003). |
| forge broadcast | `forge script --broadcast` resends on rejection, so deployment uses forge only to simulate; `scripts/escrow/tx.ts` sends once and checks the receipt and nonce on error. |
| Bundle | `@qorechain/sdk` bundles for the browser (2.9 MB minified). FlyGate keeps it server-only; `pnpm check:bundle` proves no SDK or key reaches the client. |

The six checks below belonged to the design ADR-0003 replaced (the agent linked to the owner's account as an authenticator). QoreX refuses account-authority messages from websites, so FlyGate moves money into the contract instead, and the cross-VM behavior it depends on is measured by `pnpm live:probe-crossvm`. `pnpm live:probe` rewrites the block between the markers when it runs.

<!-- live:probe:start -->
**Not run.** `pnpm live:probe` has not been run against the current design (see above).
<!-- live:probe:end -->

## File map

```
contracts/
  FlightEscrow.sol      mandate, escrow, on-chain gate rules, pqcVerify / pqcKeyStatus
  test/                 Foundry tests (rules, refunds, ML-DSA-87 ffi cross-check)
src/
  app/
    page.tsx            Plan a trip: parse, email, sealed traveler, Start agent
    trip/[id]/          Agent progress and the held flight (signed link)
    mandate/page.tsx    Approve: one QoreX transaction (deposit + openMandate)
    checkout/page.tsx   Eight gate steps with explorer links
    ticket/page.tsx     E-ticket and proofs
    api/trips/          start a trip, read it, the merchant's ML-KEM public key
    api/live/           status, mandate (prepare/confirm/close), checkout steps
  server/
    trips/              trip worker: search → gate → hold → email; store; links; ML-KEM
    live/               checkout: quote, book, pay order, proof, cancel, recovery; diana client
    duffel/             Duffel client: search, offers, hold orders, payments
  lib/
    gate.ts             gate rules
    mandate.ts          mandate format, intent parser, held-fare mandate
    escrow.ts           the exact bytes FlightEscrow verifies, and ML-DSA-87 signing over them
    pq.ts               ML-DSA-87 / ML-KEM-1024 helpers
    qorex.ts            QoreX wallet bridge
scripts/                bootstrap, deploy, probes, live:sweep, duffel:search
deployments/diana.json  every deployment, registration, window and measured flow
```
