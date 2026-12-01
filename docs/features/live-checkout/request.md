# live-checkout: original request (typed by the user at /ship, translated)

3. Connect /checkout to real transactions

Goal: Make the chain-related steps among the 8 gates send real transactions, and show real transaction hashes on screen.

What to do
- Authorization stage (/mandate):
  - Use linkAuthenticatorMsgs to bind the agent's private key and the spending rules to your account
  - Use openEvmWindowMsg to open a window with a limited scope
- Checkout stage (/checkout):
  - Lock funds: MsgExecuteEVM → FlightEscrow.book()
  - Ticket proof and release: FlightEscrow.confirmTicket()
  - Refund scenario: FlightEscrow.refund()
- Rewrite src/lib/chain.ts to replace makeTx() / fakeHash() with the SDK, changing the UI components as little as possible
- Add a "Live / Simulated" switch: if the testnet has problems, switch back to the simulated version and the Demo still runs to the end

Done criteria
- After one full Demo run, every on-chain step has a transaction that can be looked up in a block explorer
- The "Fare jumps" and "Booking fails" scenarios end up on-chain as expected: in the former no money moves, in the latter the money is refunded
- On-screen labels change accordingly: a step that is already a real transaction must no longer be labeled "Simulated tx"

Dependencies: Step 3 needs the account from step 1, and also the contract address from the deployed step 2.

## Actual state found when /ship started (2026-11-24)
- Step 1 (account bootstrap): PR #8 `chore/diana-bootstrap` is open and not merged.
- Step 2 (FlightEscrow contract): issue #7 and tickets #9–#14; branch `feat/flight-escrow` exists only locally and is not pushed to origin. Another session is integrating it. Deployment (#14) is not finished, so there is no contract address.
- This feature branch `feat/live-checkout` was created from the local `feat/flight-escrow` (157cab1).
