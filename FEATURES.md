# Features overview

escalate: off

| slug | Feature | Stage | To review (assumptions × high / conflicts) | Depends on | Branch | PR | Trial run |
|---|---|---|---|---|---|---|---|
| live-checkout | /mandate and /checkout use real transactions on the diana testnet (Live / Simulated switch) | retro-done | 6 / 2 | #8 chore/diana-bootstrap; PR #28 feat/flight-escrow (#7, deployed on diana) | feat/live-checkout | #27 | Local pnpm dev (see PR) |
| duffel-search | The agent searches Duffel test mode live, based on the signed mandate. Checkout signs a quote using the offer fetched again from Duffel. Removes Fare jumps / Booking fails | implementing | — | live-checkout | feat/duffel-search | — | `pnpm duffel:search`; local pnpm dev |
| hold-and-approve | The agent finds a ticket in the background, holds it for free with a Duffel hold, and sends an email. The owner clicks the link to see the ticket, and pays only after signing a mandate for this ticket only (ADR-0005, replaces the deposit-a-budget-first flow) | implementing | — | duffel-search; #34 Duffel order | feat/hold-and-approve | — | Local pnpm dev (needs DUFFEL_TEST_TOKEN; RESEND_API_KEY optional) |
