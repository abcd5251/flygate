# hold-and-approve spec

> Base branch: `develop` (e848bcb). Working branch `feat/hold-and-approve`.
> Decision: ADR-0005 (Proposed). Original request and discussion results: `request.md`.
> Status: **implemented** (2026-11-30), not yet run end to end with a real Duffel token and Resend. Differences from the design draft:
> - If `LINK_SECRET` is not set, the link secret is generated automatically and stored in `.data/link-secret` (no bootstrap change needed).
> - The merchant's ML-KEM-1024 key is derived from `MERCHANT_MNEMONIC`, and `GET /api/trips/kem` publishes the public key. The browser encrypts, and the server decrypts only when creating the hold.
> - The server computes the mandate from the held order and returns it with `GET /api/trips/[id]?t=`. The `/api/live/mandate` interface is unchanged, and what the owner sees in the wallet is this mandate.
> - Only offers that need no passport data (`passenger_identity_documents_required`) are held.
> - The public progress log does not include the order id or passenger data. These are returned only with a valid token.

## §1 Problem

The current flow (ADR-0003) is: enter conditions at `/` → sign a mandate at `/mandate` with QoreX, **which also deposits the whole budget** → at `/search` the agent compares prices itself and places the order automatically after a 5-second countdown.

This flow has two problems:

1. **You pay before you see a ticket.** The owner has to deposit the budget into the contract as the first step, without knowing which flight will be bought. Normal people don't book tickets this way.
2. **The agent doesn't act like an agent.** The search runs only while the `/search` page is open. Close the tab and the agent stops.

## §2 New flow

```
/                enter one sentence + Email + passenger details → Start agent
                 (no wallet, no signing, no payment)
   │  POST /api/trips → returns tripId, screen goes to /trip/<id> (watch progress; closing it is fine)
   ▼  background task
Agent            search Duffel (up to 7 days) → gate → keep only offers that can be held → rank → pick one flight
   ▼
Merchant         create a Duffel hold order (no payment) → get order id, payment_required_by
   ▼
Email (Resend)   "Agent found ZZ 101, TPE→TYO 12/20, US$389, held until 12/03 11:50"
                 [Review your held flight] → /trip/<id>?t=<signed link token>
   ▼  click the link (phone works too)
/trip/<id>       ticket details, which gates passed, hold countdown, how long the price is guaranteed
                 [Approve & pay] → /mandate?trip=<id>&t=… (must be on a computer with QoreX)
   ▼
/mandate         one QoreX transaction: MsgSend (deposit = the price of this ticket) + openMandate
                 the mandate covers this one ticket only: maxTickets = used + 1, cap = ticket price, same route, same day, same cabin, same refund conditions
   ▼
/checkout        merchant re-reads the order price from Duffel → signs quote → agent book() locks funds
                 → merchant pays the hold order in full (Duffel returns a real booking reference) → confirmTicket() releases funds
   ▼
/ticket          real booking reference (finished together with #34)

If the owner doesn't sign before payment_required_by → the hold expires on its own, the trip becomes expired, and not a cent is spent.
```

**Who may do what:**

| Action | What it needs | Reason |
|---|---|---|
| Start the agent, search, hold | Only an Email (rate limited) | Holding is free and moves nobody's money |
| View the held ticket | The signed link token in the Email | View only, cannot spend; nothing is lost if the link is forwarded |
| Pay | The owner's QoreX signature (openMandate + deposit) | Only a wallet signature can represent the owner's consent (ADR-0003 unchanged) |
| Agent places the order | On-chain mandate + the browser's session key | Same as today |

## §3 State machine (stored on the server, no longer only in sessionStorage)

```
queued → searching ─nothing found─▶ no_match (email: no matching flights, with the reasons they were blocked)
             │
             ▼
          holding ─Duffel refuses─▶ try the next holdable offer (up to 3 times) ─all fail─▶ failed
             │
             ▼
           held ──email──▶ wait for owner ─past payment_required_by─▶ expired
             │
             ▼  /mandate signed, verified on-chain
          approved → booking (book() has locked funds) ─payment fails─▶ refunded (cancel())
                            │
                            ▼
                         ticketed
```

## §4 Implementation checklist

### 4.1 Server (`src/server/trips/**`, all starting with `import "server-only"`)

| Module | Content |
|---|---|
| `store.ts` | Reads and writes trips. Stored in `.data/trips.json` (added to `.gitignore`), using "write a temp file then rename" to avoid corruption. The interface is written as `TripStore`, so it can be swapped for KV later. |
| `worker.ts` | `runTrip(id)`: walks down §3. Started by `POST /api/trips` using `after()` (`next/server`). When the server restarts, trips stuck in `searching` / `holding` are queued again. |
| `hold.ts` | Picks the offer: first pass the gate (`src/lib/gate.ts`), then keep only those with `requires_instant_payment === false`, then use the current ranking. Creates the hold order. |
| `link.ts` | Link token: `HMAC-SHA256(LINK_SECRET, tripId‖exp)`, where `exp` equals `payment_required_by`. Verification uses a constant-time comparison. |
| `mail.ts` | Sends email with Resend (plain fetch, no extra SDK). If `RESEND_API_KEY` is not set, it **does not send email**. It prints the email content to the server log instead, and `/trip/<id>` also shows "Email not sent: RESEND_API_KEY missing". |

### 4.2 Duffel (`src/server/duffel/client.ts` gets three more calls)

- `createHoldOrder(offerId, passengers)` → `POST /air/orders`, with `type: "hold"`
- `getOrder(orderId)` → reads the latest price, `payment_required_by`, `price_guarantee_expires_at`
- `payOrder(orderId, amount, currency)` → `POST /air/payments`, with `type: "balance"` (the balance in test mode)

**Price guarantee:** In the fixture, some offers have `price_guarantee_expires_at` set to `null`, meaning no price guarantee. For these offers the price may change at payment time. So there are two rules:
- When ranking, offers with a price guarantee come first.
- Always re-read the order before booking. If the price is higher than the amount the owner deposited, refuse before `book()` (no money moved) and tell the owner to use `closeMandate` to get the deposit back.

### 4.3 API routes

| Route | Purpose |
|---|---|
| `POST /api/trips` | body: parsed intent, email, encrypted passenger data. Returns `{ tripId }`. Limits: only 1 active trip per email at a time, and 5 per IP per hour. |
| `GET /api/trips/[id]?t=` | Progress and hold result. Without a token it returns progress only, no flight and no passengers. |
| `POST /api/live/mandate` | Changed: takes an extra `tripId`. The server computes the mandate from the held order and **does not use the mandate sent by the browser**. |
| `POST /api/live/checkout` | Changed: no longer takes an offer id, takes tripId instead. The merchant signs the quote from the order, and payment now really calls `payOrder`. |
| `POST /api/live/offers` | Removed (the search now runs in the background task). |

### 4.4 Screens

| Path | Change |
|---|---|
| `/` | Add an Email field and passenger details (moved over from `/mandate`). The button changes from "Create mandate" to "Start agent". No wallet connection needed. |
| `/trip/[id]` | **New page**. Shows agent progress (reusing `AgentFeed`, `FlightCard`), polling every 2 seconds. After a successful hold it shows the ticket, gate results, expiry countdown, and [Approve & pay]. |
| `/mandate` | Reads the held ticket from `?trip=&t=`. The authorization conditions become read-only (decided by that ticket), and the deposit = the ticket price. The existing "close mandate, get balance back" stays. |
| `/search` | Removed. Old links redirect to `/`. |
| `/checkout`, `/ticket` | Mostly unchanged. The label of the "Duffel order" step changes from Simulated to Live (by `source`, CODING_STANDARDS). |

### 4.5 Passenger data

Duffel needs these to create an order: `title`, `given_name`, `family_name`, `born_on`, `gender`, `email`, `phone_number`. The current form only has family name, given name, passport number, and nationality, so we add **date of birth, gender, and phone** (email comes from the trip).

As before, passenger data is encrypted in the browser to the merchant with ML-KEM-1024, then sent to `POST /api/trips`. The server decrypts it only at the moment it creates the hold order, and the store keeps only ciphertext.

### 4.6 Environment variables (`.env.example`)

```
RESEND_API_KEY=      # if empty, only print to the log, no email is sent
MAIL_FROM=           # e.g. FlyGate <agent@your-verified-domain>; for Resend testing you can use onboarding@resend.dev (can only send to your own account email)
LINK_SECRET=         # random string of 32+ bytes, generated automatically by pnpm bootstrap
APP_URL=http://localhost:3000   # used for the link in the email
```

## §5 Tests

- `src/server/trips/*.test.ts`: every branch of the state machine must run, using a fake Duffel, fake mail, and fake clock. It must cover: no holdable offer, trying the next flight after a hold is refused, expiry, refusing before `book()` when the price goes up, and `cancel()` when payment fails.
- `link.test.ts`: a tampered token, an expired token, and a token used on a different trip must all be rejected.
- Reuse the Duffel fixture from `fake.ts`, and add fixtures for the hold order and payment (first call `pnpm duffel:search` once in test mode and save the responses).
- End to end (manual): start at `/` → receive a real email → open the link on a phone and see the ticket → sign on a computer → see the booking reference returned by Duffel at `/ticket`.

## §6 Docs to update

README (screen table), `docs/FLOW.md` (flow chart, state machine, real vs simulated comparison: the Duffel order goes from simulated to real), `docs/PITCH.md` (the main line changes from "sign once, the agent buys on its own" to "the agent finds and holds a ticket, you sign once to confirm, and the chain guarantees only this amount is spent"), GLOSSARY (add **Trip**, **Hold**, **Review link**), and ADR-0003 marked as partly superseded by ADR-0005.

## §7 Undecided

1. **Keep searching when nothing is found?** This version searches for one round only, and sends a no_match email if there is no result. Whether to search again every N hours until the departure date is left for later.
2. **The contract's ticket window.** It is currently 600 seconds. Payment plus ticketing usually finishes in seconds, so it should be enough. Decide after real tests whether to adjust it.
3. **Resend sender domain.** Without a verified domain of your own, Resend can only send from `onboarding@resend.dev` to the Resend account owner's own mailbox. Using your own Gmail works for the Demo. Sending to judges needs a verified domain.
