# FlyGate pitch

Three minutes: two slides, then the live demo. Track: Post-Quantum AI Agents.

## Principles

- **One idea per slide.** The title is the conclusion, not the topic.
- **Same look as the product.** Dark navy, lime accent, Space Grotesk headings, Inter text. The deck and the demo should feel like one product.
- **Show, don't claim.** Every chain step in the demo links to the explorer.
- **Say what is test mode.** Duffel is test mode, the chain is diana testnet. Saying it first earns trust.

## Slides

| # | Title | On the slide |
|---|---|---|
| 1 | **You want an agent to book your flight. Not to hold your wallet.** | Three cards: finding the flight is work · booking means handing over money · the keys won't last (ECDSA vs quantum). Bottom line: "We need an agent that secures your seat and protects your wallet." |
| 2 | **Agent holds. You approve. Chain enforces.** | Five steps: tell it once → agent hunts → holds for free → you approve once → paid on ticket. Three guarantees: nothing spent before you sign · never more than the fare you approved · a quantum computer can't forge it. Stack line: QoreChain diana · FlightEscrow · ML-DSA-87 · ML-KEM-1024 · Duffel. |

## Script (about 3:00)

**Slide 1 (0:00–0:35)**

> Booking a flight is work. Dozens of airlines, fares and refund rules, and by the time you've compared them, the good seat is gone. That's the perfect job for an AI agent.
>
> But to actually book, today's agents need your money: your card, or a budget handed over up front. One bad prompt or one leaked key, and it can spend all of it. And those payment approvals are signed with ECDSA, exactly what quantum computers will break.
>
> So we wanted an agent that does both: it secures your seat, and it protects your wallet.

**Slide 2 (0:35–1:15)**

> That's FlyGate. The agent holds, you approve, the chain enforces.
>
> You tell it your trip in one sentence, plus your email. No wallet, no payment. The agent searches real airline fares in the background, and a rule gate drops anything that breaks your brief. It holds the best seat for free, and emails you.
>
> You approve that exact flight with one QoreX signature. That opens an on-chain mandate for this fare only, and deposits exactly its price into escrow on QoreChain. The money is released only when the merchant's ML-DSA-87 ticket proof checks out on-chain. If booking fails, you're refunded instantly.
>
> Nothing is spent before you sign, never more than you approved, and no quantum computer can forge it. Let me show you.

**Demo (1:15–3:00)**

| Screen | Line |
|---|---|
| `/` | "I type: Taipei to Tokyo, December 20, economy, refundable, max 400 dollars. FlyGate turns it into rules. I add my email and the traveler; the traveler is encrypted right here in the browser with ML-KEM-1024. Start agent. No wallet, nothing paid." |
| `/trip/[id]` | "The agent works in the background; I could close this tab. It searches real fares, and every offer goes through the gate. [N] passed, [M] were blocked, each with a reason. It picks [flight], and holds it with Duffel. Nothing paid." |
| Email | "And here's the email: it found my flight, and the hold lasts until tomorrow. Review." |
| `/trip/[id]?t=…` | "The exact flight, the rules it passed, and a countdown. If I do nothing, the hold expires and I've spent zero. Approve & pay." |
| `/mandate` | "This is the one thing I sign: one ticket, capped at this price, this route, this day. One QoreX signature deposits exactly that into FlightEscrow on QoreChain." |
| `/checkout` | "Now the agent books. The contract verifies the merchant's ML-DSA-87 quote, locks the money, and the merchant pays the airline. The money is released only after the ticket proof verifies on-chain. Every step links to the explorer." |
| `/ticket` | "My ticket, a real Duffel booking reference, and every proof. The agent did all the work, but it could never spend more than I approved, and even a quantum computer can't forge my signature. That's FlyGate." |

Fill in the bracketed numbers from the run you record. Search and hold take about 10–20 seconds; cut the wait.

## Judge Q&A

| Question | Answer |
|---|---|
| Is the chain part real? | Yes. The mandate, deposit, `book()`, `confirmTicket()`, `cancel()` and `refund()` are real diana transactions, each linked to the explorer. The merchant's ML-DSA-87 signatures are verified on-chain by `pqcVerify`. |
| Is the booking real? | Duffel test mode: the real API and airline schedules, real hold orders and payments in Duffel's sandbox, but no real ticket is issued. Going live means a live Duffel key, not new code. |
| Airlines don't take crypto. How does this work? | FlyGate's merchant is the merchant of record: it is paid from escrow and pays the airline through its Duffel account. |
| What if the AI gets prompt-injected? | It has no power to approve anything. It can only call `book()` with a merchant-signed quote that fits the owner's mandate; the contract checks the fare cap, route, day, cabin, refund rule and ticket count. |
| What if the agent's key leaks? | The key can only book what the mandate allows, and the money only moves to the merchant against a valid ticket proof, or back to the owner. The owner can `closeMandate` at any time. |
| What if Duffel's payment fails? | The merchant signs a cancel proof and `cancel()` refunds the owner at once. We have seen this happen in test mode, and the refund came back automatically. |
| Why post-quantum now? | Approvals and traveler data last for months: signatures can be forged later, and data harvested now can be decrypted later. NIST plans to retire ECDSA in the 2030s; check the exact dates before presenting. |
| Why does the email link not pay? | A link is a bearer token and can be forwarded. Only the owner's wallet signature can approve spending (ADR-0005). |

## Before recording

- [ ] `DUFFEL_TEST_TOKEN`, `RESEND_API_KEY` and `LIVE_MODE=on` set; `/api/live/status` answers `available: true`.
- [ ] Use the Gmail that owns the Resend account (the `onboarding@resend.dev` sender only delivers there).
- [ ] QoreX wallet unlocked on diana with enough QOR for the fare (`LIVE_QOR_PER_USD`, default 0.01).
- [ ] Cover image: 16:9, at least 1200×675 (`docs/assets/cover.png`).
