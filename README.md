# FlyGate

**An AI agent that finds and holds your flight, then can only spend exactly what you approved. The limit is enforced on-chain with post-quantum signatures.**

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![QoreChain diana testnet](https://img.shields.io/badge/QoreChain-diana%20testnet-7c5cff)
![ML-DSA-87](https://img.shields.io/badge/signatures-ML--DSA--87-6d4aff)
![ML-KEM-1024](https://img.shields.io/badge/encryption-ML--KEM--1024-6d4aff)
![Duffel](https://img.shields.io/badge/flights-Duffel%20test%20mode-0f294d)

![FlyGate: AI books your flight. It can't overspend.](docs/assets/cover.png)

## The problem

You want an AI agent to book your flight. You don't want it holding your wallet.

- **Finding the flight is work.** There are dozens of airlines, fares and refund rules, and the good seat is gone by the time you've compared them.
- **Booking means handing over money.** To actually buy, today's agents need your card or a budget up front. One bad prompt or one leaked key, and all of it can be spent.
- **The keys won't last.** Payment approvals are signed with ECDSA, which quantum computers are expected to break, and an approval can stay valid for months.

## How FlyGate works

**The agent holds. You approve. The chain enforces.**

| # | Step | What happens | Money moved |
|---|---|---|---|
| 1 | **Tell it once** | Type one sentence, such as *"Taipei to Tokyo, Dec 20, economy, refundable, max $400"*, plus your email and the traveler. The traveler's details are encrypted in your browser with **ML-KEM-1024**. | none |
| 2 | **Agent hunts** | A background job searches real airline fares (Duffel) across up to 7 days. Every offer goes through a rule gate: fare cap, refund rule, cabin, date, route, stops. | none |
| 3 | **Holds for free** | The agent holds the best fare with a Duffel **hold order** (no payment) and emails you a signed review link. | none |
| 4 | **You approve once** | The link shows the exact flight, price and deadline. One **QoreX** signature opens an on-chain **mandate for exactly this fare** (1 ticket, cap = price, same route, day, cabin and refund rule) and deposits exactly that amount into `FlightEscrow`. | exactly the fare, into escrow |
| 5 | **Paid on ticket** | The merchant signs the quote with **ML-DSA-87**, and the contract verifies it on-chain before locking funds. The merchant pays the held order, then signs a ticket proof that the contract verifies before releasing the money. A failed payment triggers an instant on-chain refund. | released only on a valid proof |

If you never approve, the hold lapses and nothing is spent.

```mermaid
sequenceDiagram
    actor O as Owner (QoreX wallet)
    participant S as FlyGate server (agent + merchant)
    participant D as Duffel (test mode)
    participant C as FlightEscrow (QoreChain diana)

    O->>S: Trip sentence + email + traveler sealed with ML-KEM-1024
    S->>D: Search offers (background job)
    S->>S: Gate: drop every offer that breaks the brief
    S->>D: Create hold order (no payment)
    S-->>O: Email: signed review link
    O->>C: One tx: MsgSend deposit + MsgCrossVMCall openMandate (this fare only)
    S->>C: book(quote signed with ML-DSA-87): pqcVerify, mandate rules, lock funds
    S->>D: Re-read order, pay it
    S->>C: confirmTicket(ticket proof signed with ML-DSA-87): pqcVerify, release
    Note over S,C: Payment fails: cancel() refunds at once. No proof in time: refund().
```

## Why the agent can't overspend

Every guarantee is enforced by the contract or by a signature, not by the agent behaving well.

| If… | What stops it | Where |
|---|---|---|
| The agent is prompt-injected or its server is compromised | The agent can only call `book()` with a merchant-signed quote that fits the mandate: fare cap, route, day, cabin, refund rule, ticket quota and expiry. It cannot send funds anywhere else. | `contracts/FlightEscrow.sol` |
| Someone forges the merchant's signature, now or with a quantum computer | Quotes, ticket proofs and cancel proofs are **ML-DSA-87**, verified on-chain by the `pqcVerify` precompile. The merchant's key must be registered with proof of possession (`pqcKeyStatus`). | `FlightEscrow.sol`, `src/lib/escrow.ts` |
| The email link is forwarded | The link only shows the held flight. Paying always takes the owner's own wallet signature. | `src/server/trips/link.ts` |
| The fare rises after the hold | The merchant re-reads the Duffel order before quoting and refuses a higher price before `book()`, so no money moves. | `src/server/live/checkout.ts` |
| The airline never tickets | Funds stay in escrow. A failed payment triggers `cancel()` with a signed failure proof. Once the ticket window passes, anyone can call `refund()`, and the money always goes back to the owner. | `FlightEscrow.sol`, `pnpm live:sweep` |
| A request is retried or replayed | Every checkout step is idempotent, and chain broadcasts and payments are never retried. A quote from another browser session is refused. | `src/server/live/checkout.ts` |
| Traveler data leaks from the server | It is sealed in the browser with **ML-KEM-1024** and stored only as ciphertext. The server opens it only to create the hold. | `src/lib/pq.ts`, `src/server/trips/kem.ts` |

## Built on QoreChain

| QoreChain feature | How FlyGate uses it |
|---|---|
| **Hybrid ML-DSA-87 transactions** | Every server transaction (agent, merchant, deployer) is signed with secp256k1 and ML-DSA-87 through `@qorechain/sdk`. |
| **PQC key registration with proof of possession** | `pnpm bootstrap` registers each role's ML-DSA-87 key. The contract refuses a merchant whose key isn't registered and proven. |
| **Solidity PQC precompiles** | `FlightEscrow` calls `pqcVerify` (0x…0a01) on every merchant signature and `pqcKeyStatus` (0x…0a02) on the merchant. |
| **Cross-VM (Native → EVM)** | The owner's single QoreX transaction runs `MsgSend` (deposit) and `MsgCrossVMCall` → `openMandate` atomically, with the owner as `msg.sender`. This was measured on diana (ADR-0003). |
| **EVM windows (scoped)** | Before each EVM call (`book()`, `confirmTicket()`, `cancel()`), the server opens a `MsgOpenEVMWindow` for the agent or merchant signer. The window is scoped to the `FlightEscrow` address and limited in blocks, transaction count and value. |
| **QoreX wallet** | The owner signs with their own wallet (`window.qorex.native.signAndBroadcast`). FlyGate never holds an owner key. |

`FlightEscrow` on diana: [`0xb66F174834A082cee16e7BaCC17Cb1305361C186`](https://explore.qore.network/address/0xb66F174834A082cee16e7BaCC17Cb1305361C186) ([deploy tx](https://explore.qore.network/tx/0xe22a7a12677f8debde89ac42a0c735183d0624c21cca73d3259e3d94a59171ab), block 10903033). Deployment record: [`deployments/diana.json`](deployments/diana.json).

## What's real

| Part | Status |
|---|---|
| ML-DSA-87 signatures, ML-KEM-1024 encryption, gate rules | **Real** |
| Mandate, deposit, `book()`, `confirmTicket()`, `cancel()`, `refund()` | **Real transactions** on the QoreChain diana testnet |
| Flight search, hold orders, payments, booking references | **Duffel test mode**: the real API and airline schedules, but no real ticket is issued |
| Owner signing | **Real QoreX wallet** in the browser |
| Email | **Real**, via Resend. Without a key, the review link is shown on the trip page instead. |

## Quick start

Requirements: Node 20+, pnpm, and a QoreX wallet with diana test QOR. [Foundry](https://getfoundry.sh) is needed only for the contract tests.

```bash
pnpm install
pnpm bootstrap        # writes .env.local with role keys, funds agent/merchant from OWNER, registers ML-DSA-87
pnpm dev              # http://localhost:3000
```

Then add these to `.env.local` ([`.env.example`](.env.example) lists every option):

| Variable | Needed for |
|---|---|
| `LIVE_MODE=on`, `FLIGHT_ESCROW_ADDRESS`, `FLIGHT_ESCROW_DEPLOY_BLOCK` | On-chain checkout. The address and block are in `deployments/diana.json`. |
| `DUFFEL_TEST_TOKEN` | Flight search and holds (Duffel dashboard → test mode → Access tokens). Check it with `pnpm duffel:search`. |
| `RESEND_API_KEY`, `MAIL_FROM` | Sending the review email. Optional. |

The agent runs inside the Next.js server and keeps trips in `.data/`, so use a long-running server (`pnpm dev` or `pnpm start`), not serverless.

## Tests

```bash
pnpm typecheck && pnpm lint
pnpm test:live        # 100 tests: trip worker, checkout, holds, payments, refunds, recovery
pnpm test:contracts   # Foundry: 66 FlightEscrow tests, including a real ML-DSA-87 cross-check (ffi)
pnpm check:bundle     # production build, then proof that no key or SDK leaks into the browser bundle
```

## Repository map

```
contracts/FlightEscrow.sol   escrow + mandate rules + on-chain ML-DSA-87 verification
src/app/                     pages: / (trip), /trip/[id] (agent progress), /mandate (approve), /checkout, /ticket
src/server/trips/            background agent: search → gate → hold → email; ML-KEM opening; signed links
src/server/live/             on-chain checkout: quote, book, pay order, ticket proof, cancel/refund, recovery
src/server/duffel/           Duffel client: search, hold orders, payments
src/lib/                     gate rules, intent parser, ML-DSA/ML-KEM helpers, QoreX wallet bridge
scripts/                     bootstrap, deploy, on-chain probes, refund sweep
docs/adr/                    architecture decisions (why it is built this way)
```

## Design decisions

- [ADR-0003](docs/adr/0003-owner-signs-with-own-qorex-wallet.md): the owner signs with their own QoreX wallet, and money moves into a contract, not into an agent account.
- [ADR-0004](docs/adr/0004-offers-from-duffel-priced-at-quote.md): offers come from Duffel and are re-priced at quote time.
- [ADR-0005](docs/adr/0005-agent-holds-owner-approves.md): the agent holds first, and the owner approves one exact fare.
- [docs/FLOW.md](docs/FLOW.md) has the full flow, the state machine and the diana testnet measurements. [GLOSSARY.md](GLOSSARY.md) defines the terms.

## License

[MIT](LICENSE). [AI_USAGE.md](AI_USAGE.md) documents how AI tools were used to build FlyGate.
