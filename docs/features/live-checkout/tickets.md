# live-checkout tickets

> Spec: #16 (`docs/features/live-checkout/spec.md`). All tickets are sub-issues of #16, and dependencies are set with GitHub's native blocked-by relation.
> Each ticket maps to one commit. /ship stage 4 implements only part A (#17 to #25). #26 is part B and has to wait until #14 is deployed.

In implementation order:

| # | Title | From | Depends on | Status |
|---|---|---|---|---|
| #17 | diana probe script `pnpm live:probe` | D-11, D-04, D-09, D-10, D-12, D-13, D-19, D-23, D-32 | The EVM key helper code from #13 (branch `ticket/13-evm-keys`, written only in this text, no native dependency set); the account from PR #8 | Can be done now |
| #18 | prefactor: ChainPort interface, data shapes, and four source labels | D-31, D-20, D-22, D-23, D-03, D-18 | None | Can be done now |
| #19 | Live/Simulated switch, `/api/live/status`, and key leak protection | D-02, D-04, D-05, D-07, D-08, D-24, D-25, D-27, D-31, D-33 | #18; #13 helper code | Can be done now (after #18) |
| #20 | /mandate sends three real transactions (link, window, setMandate) in Live mode | D-06, D-09, D-10, D-12, D-13, D-14, D-15, D-25, D-26, D-28, D-29, D-30 | #17, #19 | Can be done now (once prerequisites are done) |
| #21 | Real lock and proof transactions for the /checkout Ticketed scenario | D-09, D-11, D-14, D-15, D-16, D-19, D-21, D-28, D-30, D-32 | #20 | Can be done now (once prerequisites are done) |
| #22 | Fare jumps shows FareOverCap with eth_call, proving no money moved | D-17, D-16 | #21 | Can be done now (once prerequisites are done) |
| #23 | Booking fails really locks funds, then refunds right away with cancel() | D-18, D-19, D-10, D-16 | #21 | Can be done now (once prerequisites are done) |
| #24 | On failure, Finish in Simulated mode; reloading does not resend | D-26, D-28, D-30 | #21 | Can be done now (once prerequisites are done) |
| #25 | `pnpm live:sweep` returns money stuck in the contract | D-26, D-18, D-10 | #19 | Can be done now (once prerequisites are done) |
| #26 | [BLOCKED on #14] Part B: run the three scenarios on diana and accept them | D-01, D-33, D-11 | #14; #17 to #25 | **blocked** (part B, `ready-for-human`) |

D-34 (out of scope) has no matching ticket.

## Decisions the agent made on its own in this stage (user not present)

- How it was split and how fine: #18 is the prefactor done first, with Simulated mode behavior unchanged. Fare jumps, Booking fails, failure refund, and sweep each became their own ticket.
- The #13 helper is listed only as a text dependency, with no native blocked-by: the `ticket/13-evm-keys` branch is already implemented and just not yet merged into `feat/flight-escrow`, so there is no need to wait for issue #13 to close. During implementation, merge that branch directly (the same commits, no copied code). This is my reading of D-04.
- #19 is not blocked by #17: the status and the switch do not depend on probe results. The Live transaction path from #20 onward depends on the probe.
- #26 uses `ready-for-human`, not `ready-for-agent`: it is the manual acceptance in spec §5 / D-33 (5), and its title is also marked [BLOCKED on #14]. The diana runbook is written in #26.
- `check:bundle` and `server-only` are merged into #19: they are the safeguard when the first server-only module appears.
