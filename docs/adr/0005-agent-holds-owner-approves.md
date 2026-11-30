---
status: accepted
---

# The agent finds and holds a fare; the owner approves that exact fare by email and one wallet signature

Status: Accepted (hold-and-approve). Supersedes the "deposit a budget first, the agent books on its own" part of ADR-0003; the wallet signing, the session key and FlightEscrow are unchanged.

Under ADR-0003 the owner signs a mandate and deposits a budget before seeing any flight, and the agent then books by itself. People are asked for money before they know what they are buying. Now the owner only types the trip, an email address and the passenger details, and no signature is needed. A server job searches Duffel, runs every offer through the gate, picks one that Duffel lets FlyGate hold without paying (`payment_requirements.requires_instant_payment = false`), and creates a Duffel hold order. It then emails the owner a signed link. The link only shows the held fare and its deadline (`payment_required_by`). It cannot spend, because it can be forwarded and is often opened on a phone without QoreX. To buy, the owner signs one QoreX transaction on `/mandate` that opens a mandate narrowed to exactly that fare and deposits exactly its price: one ticket, cap = price, that route, day, cabin and refund rule. Only then does the agent `book()`. The merchant pays the hold order, and `confirmTicket()` releases escrow against the ticket proof. If the owner never signs, the hold lapses and nothing was spent. The merchant re-reads the order price from Duffel before quoting, because a hold's price guarantee can end before its payment deadline. A higher price is refused before `book()`, and the owner can `closeMandate` to take the deposit back. This also makes #34 (a real Duffel order) part of the flow, since holding a fare and paying for it use the same Orders API.

Considered:
- A small refundable deposit to hold the seat. FlyGate would have to take the owner's money before they approve, so the owner would sign twice. Duffel's hold is free.
- Letting the email link approve on its own. A link is a bearer token and can't prove the owner's consent. A wallet signature can.
- Keeping the autonomous budget flow alongside. Two paths would double the screens and the demo script for little gain.
- Holding through a serverless queue (KV + cron). This is deferred: the demo runs on one machine, so a local job store and an in-process worker are enough.
