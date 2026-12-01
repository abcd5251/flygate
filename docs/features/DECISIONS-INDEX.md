# Cross-feature decisions index

Format: `<slug>/D-xx｜one-line conclusion｜basis｜impact｜status`

## live-checkout

- live-checkout/D-01｜Deliver in two stages: build the adapter layer, the switch, and tests now; run the diana acceptance test after #14 is deployed｜Docs｜High｜Valid
- live-checkout/D-02｜Read the contract address from the server env variable FLIGHT_ESCROW_ADDRESS; disable Live if it is missing or invalid｜Assumption｜Medium｜Valid
- live-checkout/D-03｜Do not change ADDRESSES.escrow; the release and refund wording follows #14 / #7 (cross-feature conflict: #14 overlaps in frontend scope)｜Docs｜High｜Valid
- live-checkout/D-04｜Branch from feat/flight-escrow and take ticket/13 by merge; the PR targets develop; merge order #8 → flight-escrow → this feature｜Docs｜Medium｜Valid
- live-checkout/D-05｜All on-chain signing happens in Next.js Route Handlers; the browser does not import the SDK (ADR-0001)｜Docs｜High｜Valid
- live-checkout/D-06｜In Live mode the server signs for QoreX using OWNER_MNEMONIC, and WalletModal is labeled "Demo owner key (server)"｜Assumption｜High｜Valid
- live-checkout/D-07｜Key leak prevention: server-only modules, scan the bundle after build, keep .env* out of git｜Docs｜High｜Valid
- live-checkout/D-08｜Live routes are enabled only when LIVE_MODE=on and only used locally; the server builds calldata itself｜Assumption｜High｜Valid
- live-checkout/D-09｜book() goes through the MsgExecuteEVM authenticator lane: the agent's coin-60 key signs, the agent's qor1 is the relayer, and the money comes from the owner account｜Code｜High｜Valid
- live-checkout/D-10｜setMandate is sent by the owner's EVM signer; the agent field holds the owner account 0x; refunds go back to the owner's EVM signer (ADR-0002)｜Assumption｜High｜Valid
- live-checkout/D-11｜The first ticket is the diana probe (pnpm live:probe); keep the lane as a setting and fall back to the EOA lane if needed｜Assumption｜High｜Valid
- live-checkout/D-12｜The window is opened on the owner account and allows only FlightEscrow; transaction order is link → window → setMandate｜Code｜High｜Valid
- live-checkout/D-13｜Spending rules: perTxLimit equals the ticket price cap, dailyLimit = spent today + perTxLimit × maxTickets, and allowedEvmCalls allows only the escrow's book() selector｜Measured｜High｜Corrected
- live-checkout/D-14｜Live converts 1 US$ = 0.01 QOR (cross-feature conflict: #7 uses 1 QOR = US$1)｜Docs｜High｜Valid
- live-checkout/D-15｜Offer / Mandate map to the contract Quote / Mandate: city codes, unix day, ticketWindow 600 seconds, all encoded through escrow.ts｜Code｜High｜Valid
- live-checkout/D-16｜Ticketed has 2 real transactions (book, confirmTicket); release shares confirmTicket's hash; verify uses eth_call｜Code｜High｜Valid
- live-checkout/D-17｜Fare jumps sends no transaction; it simulates book() with eth_call to get FareOverCap, and reads the balance before and after to confirm it did not change｜Code｜Medium｜Valid
- live-checkout/D-18｜Booking fails refunds immediately with cancel() (a CancelProof signed by the merchant), not refund()｜Code｜High｜Valid
- live-checkout/D-19｜confirmTicket / cancel are sent by the agent's coin-60 EOA, and the authority comes from the merchant's signature｜Code｜High｜Valid
- live-checkout/D-20｜SourceTag has four kinds: Real crypto / Live tx / Live read / Simulated tx｜Code｜Medium｜Valid
- live-checkout/D-21｜The simulated wording in checkout, ticket, and WalletModal follows the mode; the drill stays simulated｜Code｜Low｜Valid
- live-checkout/D-22｜ChainTx and BookingStep get source and explorerUrl; the sessionStorage key does not change｜Code｜Low｜Valid
- live-checkout/D-23｜Explorer links use {explorer}/tx/{hash}; whether a 0x hash can be looked up is confirmed by the probe｜Code｜Low｜Valid
- live-checkout/D-24｜The switch is in PresenterPanel, default Simulated; in Live mode the Header shows a badge｜Assumption｜Low｜Valid
- live-checkout/D-25｜The switch is locked while a flow is running; the mandate records which mode signed it; Reset keeps the mode｜Assumption｜Medium｜Valid
- live-checkout/D-26｜No silent automatic fallback: provide a "Finish in Simulated mode" button, and clean up locked funds with pnpm live:sweep｜Assumption｜High｜Valid
- live-checkout/D-27｜/api/live/status checks the address, chain id, merchant PQC key, and each account's balance, and caches the result for 30 seconds｜Code｜Medium｜Valid
- live-checkout/D-28｜Broadcasts are not retried; the server uses (step, bookingId) for idempotency; after a refresh it reads events to derive the state and does not resend｜Code｜High｜Valid
- live-checkout/D-29｜On-chain maxTickets = tickets already used (Booked logs + book() calls the owner ran successfully through MsgExecuteEVM) + mandate.maxTickets｜Measured｜High｜Corrected
- live-checkout/D-30｜Done means confirmed on-chain; keep the original animation pace; wait at most 30 seconds per step｜Docs｜Low｜Valid
- live-checkout/D-31｜chain.ts gets a ChainPort interface with two implementations, simulated and live; the server side lives in src/server/live｜Code｜Medium｜Valid
- live-checkout/D-32｜The merchant signs with the key derived by derivePqcCanonical and registered on-chain, not merchantKeys(seed)｜Code｜High｜Valid
- live-checkout/D-33｜Tests: node:test for pure functions, FakeChain for the flow, a bundle scan, plus a manual diana runbook｜Docs｜Medium｜Valid
- live-checkout/D-34｜Out of scope: drill, on-chain revocation, Duffel, Claude, real wallets, mainnet, changing the contract｜Docs｜Low｜Valid
