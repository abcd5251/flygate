# live-checkout: Decision Record

> Feature: connect /mandate and /checkout to real diana testnet transactions, and add a Live/Simulated switch.
> Original request: `docs/features/live-checkout/request.md`.
> Method: auto-grill. The questioner and the answerer take strict turns in the same session (write the question and its branch first, then switch to the answerer). The user is not present, so the answerer answers every question automatically. `escalate: off` in `FEATURES.md`, so there are no "needs confirmation" questions.
> Evidence date: 2026-11-24, branch `feat/live-checkout` (cut from local `feat/flight-escrow` at 157cab1).

## Summary
- Questions: 34 (code 16 / docs 9 / assumptions 9)
- Review first: 6 questions (assumption × high impact), 2 questions (cross-feature conflict)

## Review checklist (by priority)
1. Cross-feature conflict: D-03, D-14
2. Assumption × high impact: D-06, D-08, D-10, D-11, D-26, D-29
3. Assumption × medium/low impact: D-02, D-24, D-25

## Design tree (branch overview)

1. Scope and dependencies: D-01 to D-04
2. Signing and key location: D-05 to D-08
3. Account topology and submission path (lane): D-09 to D-13
4. Amount units and data mapping: D-14 to D-15
5. Mapping scenarios to on-chain results: D-16 to D-19
6. On-screen labels and transaction links: D-20 to D-23
7. Live/Simulated switch and fallback: D-24 to D-27
8. Idempotency and cross-round state: D-28 to D-30
9. Code structure: D-31 to D-32
10. Testing and out of scope: D-33 to D-34

Every branch has a conclusion. The 40-question limit was not reached.

## Decisions

### D-01 The contract is not deployed yet (#14 is unfinished). What does this feature deliver this time?
- Branch: Scope and dependencies > Delivery boundary
- Answer: Two parts. **Part A (do now, can open a PR)**: the Live adapter layer, server-side route handlers, the Live/Simulated switch, label rewrites, the fallback mechanism, and automated tests that do not depend on the testnet (using a fake chain implementation). **Part B (after #14 is deployed and its e2e has run)**: run the Demo's three scenarios once on diana, and record the explorer links in `docs/FLOW.md`. The request's completion criterion, "every on-chain step has a transaction you can look up in the block explorer", is listed as Part B acceptance. Until Part B is done, the PR description must state clearly that this item is not yet accepted. When the contract has no address, Live is disabled and the Demo still runs to the end in Simulated mode (see D-02).
- Basis: [Docs] `docs/features/live-checkout/request.md`, "Actual state found when /ship started"; GitHub #14 (OPEN, no acceptance items checked)
- Confidence: High
- Impact: High (decides what this PR can claim as done, and how acceptance is scheduled)
- Other options considered: wait for #14 to finish before starting (blocks the whole pipeline); deploy our own contract first (competes with #14's deployment and leaves two addresses)
- Conflict: None
- Status: Active
- Affects: start of spec (dependencies and delivery), spec §1, spec §2, spec §4.1, spec §5, spec §7, #26

### D-02 Where does Live mode read the contract address from? What happens when it is missing?
- Branch: Scope and dependencies > Contract address
- Answer: Read it from the server environment variable `FLIGHT_ESCROW_ADDRESS` (kept in `.env.local`, with an empty field added to `.env.example`). Also add `FLIGHT_ESCROW_DEPLOY_BLOCK`, used by D-29 to query logs. In any of the following cases Live is judged "unavailable", and `/api/live/status` returns the reason: not set, not a valid 0x address, `eth_getCode` returns empty, or the EVM chain id is not 9800. The switch is disabled and shows "Live unavailable: FlightEscrow not deployed". Live mode must not use the fake address in `ADDRESSES.escrow` as a default.
- Basis: [Assumption] The repo has no format or path for a deployment record yet (#14 only says to write a deployment record). The escrow in `src/lib/chain.ts:20` is a fake address
- Confidence: Medium
- Impact: Medium (it is only a configuration source; switching to a deployment record file is cheap)
- Other options considered: read the deployment record produced by #14 (format not decided yet); hard-code it in `chain.ts` (changing the address needs a code change, and it would conflict with #14, see D-03); a `NEXT_PUBLIC_` variable (the address is public data, but it cannot be changed at runtime)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.1, spec §4.8, #19

### D-03 #14's scope also includes "replace `ADDRESSES.escrow` and map the release step to the `Released` event in `confirmTicket`". This overlaps with the `chain.ts`/`booking.ts` changes in this feature. How do we split the work?
- Branch: Scope and dependencies > Overlap with flight-escrow
- Answer: This feature does **not** change the `ADDRESSES.escrow` constant. Simulated mode keeps using it as the placeholder address on screen, and Live mode uses the address from D-02. The text for the release and refund steps adopts the wording already written in #14 and #7: release is "`Released` event · `confirmTicket()`", and the failure refund is "`FlightEscrow.cancel()`" (see D-18). Whichever side merges first, the other side adopts the same text when it merges. The PR description must list this overlap.
- Basis: [Docs] GitHub #14 "Small frontend changes"; #7 "Frontend touch points (minimal)"; `src/lib/booking.ts:11-12`
- Confidence: Medium
- Impact: High (cross-feature conflict)
- Other options considered: take over #14's small frontend changes in this feature (would touch someone else's acceptance items); wait for #14 to merge before changing the text (slows this feature down)
- Conflict: Overlaps with the frontend change scope of flight-escrow (issue #14, not yet registered in DECISIONS-INDEX)
- Status: Active
- Affects: start of spec (dependencies and delivery), spec §4.1, spec §6, spec §7, #18

### D-04 PR #8 and `feat/flight-escrow` are both unmerged, and the EVM key helper in `ticket/13-evm-keys` is not yet merged into `feat/flight-escrow`. How does this feature handle these dependencies?
- Branch: Scope and dependencies > Unmerged branches
- Answer: `feat/live-checkout` keeps growing from `feat/flight-escrow`. When we need `scripts/evm/keys.ts` (the coin-60 signer for each role), wait until ticket/13 is merged into `feat/flight-escrow`, then merge it in. Do not copy the code. The PR targets `develop`, and the description states the merge order: #8 → flight-escrow → live-checkout.
- Basis: [Docs] User memory "PR base is develop"; `git log feat/flight-escrow..ticket/13-evm-keys` shows 2 unmerged commits; PR #8 is OPEN
- Confidence: High
- Impact: Medium (only affects merge order and diff size)
- Other options considered: copy keys.ts in (there would be two copies later); merge ticket/13 directly (bypasses flight-escrow's integration)
- Conflict: None
- Status: Active
- Affects: start of spec (dependencies and delivery), spec §4.1, #17, #19

### D-05 Where are Live-mode on-chain transactions signed: the browser, a Next.js server route, or a script?
- Branch: Signing and key location > Signing location
- Answer: **All signing happens in Next.js Route Handlers** (`src/app/api/live/*/route.ts`, Node runtime). Private keys are derived from the server-side environment variables `OWNER_MNEMONIC`, `AGENT_MNEMONIC` and `MERCHANT_MNEMONIC`. These three are already in `.env.local` and must never get a `NEXT_PUBLIC_` prefix. The browser side never imports `@qorechain/sdk`. The browser keeps only the current Demo ML-DSA-87 signing and ML-KEM encryption (`src/lib/pq.ts`), which is the part labeled "Real crypto" on screen. Scripts are used only for the diana probe (D-11) and later cleanup (D-26), not for the Demo flow itself.
- Basis: [Docs] `node_modules/next/dist/docs/01-app/02-guides/environment-variables.md` (variables without the `NEXT_PUBLIC_` prefix exist only in the Node environment); `docs/FLOW.md` "Browser bundle conclusion" (the SDK is about 560 KB gzipped, and the agent and merchant keys were already planned to live on the server); #2 user story 23 (mnemonics must not leak)
- Confidence: High
- Impact: High (decides the key boundary and the overall architecture, see ADR-0001)
- Other options considered: owner signs in the browser with the mnemonic (sends the mnemonic into the browser, rejected); connect a real QoreX wallet (no integration today, scope too large); run everything with scripts first and have the screen show pre-recorded hashes (that would not be Live, rejected)
- Conflict: None
- Status: Active
- Affects: spec §1, spec §2, spec §3, spec §4.2, #19

### D-06 In Live mode there is no real wallet. Who actually signs the owner's "Sign with QoreX"? How should the screen label this honestly?
- Branch: Signing and key location > Owner signing
- Answer: The signing window (WalletModal) UI does not change. The first two steps still do a real ML-DSA-87 signature and ML-KEM encryption in the browser. After that, the on-chain transactions are signed by the server with `OWNER_MNEMONIC`, standing in for the QoreX wallet. In Live mode, the "Simulated" badge in the WalletModal title bar becomes "Demo owner key (server)", and each on-chain step shows the real transaction hash. Simulated mode does not change.
- Basis: [Assumption] The repo has no wallet integration. `src/components/WalletModal.tsx:22` notes that this is a simulated wallet
- Confidence: Medium
- Impact: High (the server sends real transactions from the owner's account, which is an external side effect; it also affects whether what we tell the judges is true)
- Other options considered: skip the owner's on-chain steps in Live mode and let only the agent send transactions (cannot do the authorization stage the request needs); remove the badge (dishonest); ask the presenter to run a script by hand in a terminal (interrupts the Demo)
- Conflict: None
- Status: Active
- Affects: spec §1, spec §2, spec §3, spec §4.2, spec §4.7, spec §7, #20

### D-07 What mechanism makes sure private keys and mnemonics never reach the browser bundle or git?
- Branch: Signing and key location > Leak prevention
- Answer: Three layers of defense. (1) All server-side Live modules live in `src/server/live/`, and their first line is `import "server-only"` (add the `server-only` package, which is not in node_modules today). If a client component imports these modules by mistake, the build fails right away. (2) Add `pnpm check:bundle`: after `next build`, it scans `.next/static` and fails if any of these marker strings appear: `MNEMONIC`, `qorechain-evm-auth`, `@qorechain/sdk`. (3) `.gitignore` already excludes `.env*` and lets only `.env.example` through, and `.env.example` lists variable names only. API responses return public data only (addresses, hashes, error codes) and never any key material.
- Basis: [Docs] `node_modules/next/dist/docs/01-app/02-guides/data-security.md`, "Preventing client-side execution of server-only code"; `.gitignore` (`.env*`, `!.env.example`)
- Confidence: High
- Impact: High (a leaked key cannot be recovered)
- Other options considered: rely only on not adding `NEXT_PUBLIC_` (breaks as soon as someone imports it on the client); the React taint API (still experimental)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.2, spec §4.10, spec §5, #19

### D-08 What if the Live routes that sign on someone's behalf get used as a "signing service" by anyone?
- Branch: Signing and key location > Abuse protection
- Answer: The Live routes are enabled only when the server environment variable `LIVE_MODE=on`; otherwise they always return 404. Live is used only when the presenter runs `pnpm dev` or `pnpm start` locally, and is not deployed to a public host. The routes accept only structured parameters (`offerId`, `scenario`, `bookingId`). The server builds the quote, calldata and amounts itself from `DEMO_OFFERS` and the mandate. The client cannot send arbitrary calldata or name a payee.
- Basis: [Assumption] The repo has no deployment config; `docs/FLOW.md` does not say the Demo will be deployed publicly
- Confidence: Medium
- Impact: High (if abused, the owner account's test coins get spent)
- Other options considered: add an API token (the presenter has one more secret to manage); check only the localhost Host header (easy to bypass)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.2, spec §4.10, spec §6, spec §7, #19

### D-09 Which submission path does the locking call `FlightEscrow.book()` take? Who signs, who pays the fee, and which account does the money come from?
- Branch: Account topology and lane > Path of book
- Answer: As the request says, use **`MsgExecuteEVM` on the authenticator lane**.
  - The agent key is the coin-60 secp256k1 key from the agent mnemonic, bound with a 20-byte ETH address, with scheme `secp256k1`. Use `signAuthenticatorLinkEip191` to produce the proof of possession.
  - The agent signs `evmAuthSignBytesV2` (use `resolveEvmAuthDigestVersion` to confirm the digest version diana expects, and read the nonce with `fetchAuthNonce`).
  - The **relayer** is the agent's bootstrap account (coin-118 qor1, with ML-DSA-87 registered and a balance). It does the hybrid signing and pays the fee.
  - The contract call is sent from the **owner account's 0x address**, so `msg.value` really comes out of the owner's wallet.
  - Always call `assertAuthenticatorExecutionsSucceeded` after broadcast, because a code 0 transaction can still be a failed execution.
- Basis: [Code] `node_modules/@qorechain/sdk/dist/index.d.ts` near line 3185 (EVM lane: "an EVM call/transfer from the account's 0x address"), line 14666 `executeEvmMsg` (the relayer broadcasts and pays the fee), line 14863 `linkAuthenticatorMsgs`, line 14911 `assertAuthenticatorExecutionsSucceeded`; `scripts/evm/keys.ts` in `ticket/13-evm-keys` (the account and the signer are two different addresses)
- Confidence: Medium (the SDK docs are very clear, but it has not been tested on diana)
- Impact: High (sends a real payment from the owner account)
- Other options considered: the agent's coin-60 EOA sends the EVM transaction directly (the path of #14's e2e; the money would come from the agent instead of the owner, and it does not use the `MsgExecuteEVM` the request specifies, so it is kept as a fallback, see D-11)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.3, #17, #20, #21

### D-10 The contract pays refunds to the caller of `setMandate`, but the owner account's 0x address has no EVM private key that can sign (a finding from #13). So who sends `setMandate`, and where does the refund go?
- Branch: Account topology and lane > Mandate and refund destination
- Answer:
  - `setMandate(agent, mandate)` is sent by the **owner's coin-60 EVM signer** as a normal EVM transaction.
  - The `agent` parameter is the **owner account's 0x address**, because under D-09's path this address is the `msg.sender` of `book()`.
  - The `owner` the contract records, which is the refund destination, is the owner's EVM signer.
  - On screen, both addresses are labeled "your wallet", shown on two lines: "Payment: owner account qor1…/0x…" and "Refund: owner EVM address 0x…". We do not pretend they are the same address.
  - When verifying "money refunded", compare the balance change of the refund address.
- Basis: [Assumption] Inferred from `contracts/FlightEscrow.sol:175-182` (`m.owner = msg.sender`), `:280-285` (`_send(b.owner, …)`), and the comments in ticket/13 `scripts/evm/keys.ts` (a coin-118 account has no EVM private key). Not yet verified on chain
- Confidence: Low
- Impact: High (decides where real money flows, and the Demo narrative. See ADR-0002)
- Other options considered: change the contract so refunds go to the payer who placed the order (that is #7's scope, and the contract is already tested); have the owner bind a separate key and send `setMandate` through `MsgExecuteEVM` (spending rules are shared by the whole account, so the agent could also call `setMandate` and raise its own cap, rejected); move everything to the EOA lane (the fallback in D-11)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.3, spec §4.4, spec §7, #17, #20, #23, #25
- 2026-11-25 note (merged flight-escrow 7f3fc25): the contract changed to `mandates[owner][agent]`. `Quote` gained a merchant-signed `owner` field. `book()` checks against `mandates[quote.owner][msg.sender]`, and the refund goes to `quote.owner`. The topology of this decision is unchanged: `quote.owner` is the owner's EVM signer (the sender of `setMandate`), and `quote.agent` is still the `msg.sender` of `book()`. The line numbers in the original basis are out of date.

### D-11 The on-chain behavior that D-09 and D-10 depend on has not been verified (who `msg.sender` is for `MsgExecuteEVM`, whether a coin-60 signer must also register PQC and open a window before sending an EVM transaction, and whether `allowedEvmCalls` can restrict to a function selector). How do we reduce the risk?
- Branch: Account topology and lane > Unverified facts
- Answer: The **first implementation ticket is a diana probe script**, `pnpm live:probe`. It uses small transactions and a temporarily deployed probe contract (or #14's contract) to confirm four things:
  1. The `msg.sender` of `MsgExecuteEVM`.
  2. What preconditions a coin-60 signer needs to send an EVM transaction.
  3. Whether `allowedEvmCalls` with a selector takes effect.
  4. Whether the explorer recognizes 0x EVM transaction hashes (D-23).

  Write the results into the "diana testnet measurements" section of `docs/FLOW.md`. The adapter layer keeps a `lane: "authenticator" | "eoa"` setting point. If the probe proves the authenticator lane does not work, fall back to the EOA lane verified by #14's e2e (the agent's coin-60 EOA calls `book()` directly). The screen then says "agent EOA", and the PR description explains why we deviated from the request.
- Basis: [Assumption] The window module notes in `node_modules/@qorechain/sdk/dist/index.d.ts` (near line 3440: "From v3.2.0 an EVM transaction is admitted only from an account that holds a registered ML-DSA key AND has opened a bounded authorisation window") may or may not apply to a coin-60 signer. It is not clear today
- Confidence: Medium
- Impact: High (the probe sends real transactions; its results may also overturn D-09, D-10 and D-12)
- Other options considered: write everything per D-09 and debug on chain later (the failure cost would land on the eve of the Demo); do only the EOA lane (does not meet the request)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.3, spec §5, spec §7, #17, #21, #26

### D-12 Who does `openEvmWindowMsg` open the window on? How is its scope set? What is the order relative to other transactions?
- Branch: Account topology and lane > Scoped window
- Answer:
  - The sender is the owner account (qor1).
  - `allowedTargets = [FlightEscrow address]`.
  - `maxTxs = mandate.maxTickets`.
  - `maxValue` equals "the per-ticket cap plus the maximum fee", times `maxTickets`, in uqor, rounded up.
  - `blocks` is the smaller of 3,600 and "the number of blocks until the mandate expires", about 1 hour.
  - The transaction order is fixed: link (Cosmos transaction) → open window (Cosmos transaction) → `setMandate` (EVM transaction). The reason is that opening a window advances the EVM nonce, so the EVM transaction must be signed after the window is open.

  If the D-11 probe finds the window does not govern `MsgExecuteEVM`, we still open the window (the request specifies it), but the descriptions of the two "Scoped window · allowedTargets/maxTxs" rows in the /mandate rules table must be changed to what it actually restricts. They must not claim it blocks the agent.
- Basis: [Code] `node_modules/.pnpm/@qorechain+evm@0.14.0…/dist/window.d.ts:44-69` (`OpenEvmWindowParams`); SDK `index.d.ts` near line 3440 ("Opening a window advances the EVM nonce", "maxValue bounds value PLUS the maximum fee", "blocks is a block count"); `src/lib/mandate.ts:203-208` (rules table)
- Confidence: Medium
- Impact: High (the owner account sends real transactions)
- Other options considered: open the window on the owner's EVM signer, only to let `setMandate` through (whether this is needed depends on the D-11 probe, which may switch to this approach); open `blocks` to the cap of 17,280 (about 5 hours, scope too wide)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.4, #17, #20

### D-13 How are the spending rules and permission parameters of `linkAuthenticatorMsgs` set?
- Branch: Account topology and lane > Spending rules
- Answer:
  - `owner` is the owner's qor1, and `account` is omitted (it defaults to the owner).
  - `scheme` is `secp256k1`, and `pubkey` is the 20 bytes of the agent's ETH address.
  - `permissions = ["evm"]`, and `expiryUnix` equals the mandate's `expiresAt`. Also pass `chainId: "qorechain-diana"` so the SDK verifies the proof of possession locally first.
  - Only one `spendingRule`:
    - `perTxLimit` is the fare cap converted to uqor (D-14).
    - `dailyLimit` is "the amount the agent key has already spent today (UTC) + `perTxLimit × maxTickets`". The chain accumulates the daily limit per UTC calendar day, and replacing the rule does not reset it. So every link (re-signed after each Reset Demo round) adds what was already spent today, so each round has its full allowance. Amount already spent = the sum of `value` of the `MsgExecuteEVM` transactions the owner account executed successfully today (read from the same transaction history as D-29). If it cannot be read, signing fails. We do not guess a number. The EOA lane does not go through the linked key and does not read the history.
    - `allowedEvmCalls = ["0x<escrow>/0x<book() selector>"]`, **allowing only `book()`**, never including `setMandate` or `revokeMandate`.
    - `enabled = true`.
  - `MsgUpdateSpendingRules` replaces the rules wholesale, so always send the complete set.
- Original answer: `dailyLimit` is `perTxLimit × maxTickets` (everything else the same).
- Basis: [Measured] On diana, the second round's `book()` within the same UTC day failed: "daily limit 4000000uqor exceeded: spent 3620000, remaining 380000". The first round was tx `2E7F4CAA…`. SDK `index.d.ts` lines 7248-7255 (the daily limit is counted per UTC calendar day). Original basis [Code]: SDK `index.d.ts` lines 7256-7295 (`SpendingRule`: the selector format of `perTxLimit`, `dailyLimit`, `allowedEvmCalls`), lines 14821-14863 (`LinkAuthenticatorMsgsInput`, and "REPLACES the account's rules wholesale")
- Confidence: High (after the correction, verified read-only on diana: 3,620,000 uqor spent today, matching the on-chain message)
- Impact: High (this rule set decides how much damage can be done if the agent key leaks)
- Other options considered: allow the whole contract `0x<escrow>` (the agent could then call `setMandate`, rejected); `permissions = ["all"]` (scope too large)
- Conflict: None
- Status: Corrected
- Affects: spec §2, spec §3, spec §4.4, #17, #20, commit 6e51d0c (Live link: daily limit = spent today + this round's budget)

### D-14 In Live mode, how many QOR does a US$ fare convert to?
- Branch: Amount units and data mapping > Conversion rate
- Answer: Live mode uses **1 US$ = 0.01 QOR**, adjustable with the server environment variable `LIVE_QOR_PER_USD`. The screen still shows US$389, with a note beside it: "≈ 3.89 QOR on diana". `maxFareWei` and `priceWei` in the contract use the same conversion rate. Reason: after bootstrap the owner has only about 60 QOR left, and the faucet gives only 100 QOR every 24 hours. At 1:1, a US$389 ticket cannot be paid for at all.
- Basis: [Docs] #2 user stories 13 and 14 (the owner has about 60 QOR left after the funds are split); `docs/FLOW.md`, the "Faucet" row; #7 "UI convention is 1 QOR shown as US$1"
- Confidence: High
- Impact: High (cross-feature conflict, and the rate is written into on-chain amounts)
- Other options considered: keep 1:1 (balance not enough); change the Demo fares to US$3.89 (the screen would not look like a real booking site); claim the faucet for several days (still not enough, and it needs a manual login)
- Conflict: Inconsistent with flight-escrow (issue #7 Implementation Decisions "1 QOR shown as US$1", not yet registered in DECISIONS-INDEX). #7's convention is used only in its own e2e script. This feature converts only on the Live screen and does not change the contract
- Status: Active
- Affects: spec §3, spec §4.5, spec §7, #20, #21

### D-15 How do the Demo's Offer and Mandate map to the contract's `Quote` and `Mandate` structs?
- Branch: Amount units and data mapping > Struct mapping
- Answer:
  - `offerId` is `keccak256(utf8(offer.id))`.
  - `origin`/`destination` use the mandate's city codes (TPE/TYO), not airport codes.
  - `departDay` is the UTC midnight of `offer.date` divided by 86,400. `departFrom`/`departTo` use the same conversion.
  - `cabin` mapping: economy is 0, premium is 1, business is 2.
  - `refundable` uses `offer.refundable` directly.
  - `expiresAt` is the current time plus 20 minutes, the same as the Simulated `validUntil`.
  - `ticketWindow` is 600 seconds.
  - `merchant` is the 0x address of the merchant's bootstrap account (`pqcKeyStatus` can look it up). `agent` is filled in following the path in D-09/D-10.
  - `mandateHash` is the current `signed.hash` (the SHA-256 computed in the browser, 32 bytes).
  - The on-chain `maxTickets` value is computed per D-29.
  - All encoding goes through `src/lib/escrow.ts`, with no separate implementation.
- Basis: [Code] `contracts/FlightEscrow.sol:65-93`; `src/lib/escrow.ts:43-55`, `:108-118`; `src/lib/mandate.ts:34-47`; `src/app/checkout/page.tsx:46-55`; #7 "city codes, not airport codes"
- Confidence: Medium
- Impact: High (these values go straight into the on-chain signed message; a wrong mapping makes `book()` revert)
- Other options considered: set `ticketWindow` to 120 seconds (too tight for the Demo's pace; it could expire if the verification step stalls); put ASCII directly in `offerId` (variable length)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.5, #20, #21

### D-16 In the "Ticketed" scenario, which of the 8 gates send real transactions?
- Branch: Scenario mapping > Ticketed
- Answer:
  - `quote`: the server makes a real ML-DSA-87 signature over the on-chain-format Quote with the merchant key. No transaction is sent.
  - `verify`: an `eth_call` to `pqcVerify` at `0x…0a01`. This is an on-chain read-only query, labeled "Live read", with no transaction hash.
  - `rules`: checked off-chain with `gate.ts` as before.
  - `lock`: a **real transaction**, `MsgExecuteEVM` → `book()`.
  - `order`, `ticket`: Duffel and PNR are simulated as before.
  - `proof`: a **real transaction**. The merchant signs the TicketProof and `confirmTicket()` is sent.
  - `release`: sends no extra transaction. It shows the same hash as `proof`, with the description "`Released` event".

  So the Ticketed scenario has 2 real transactions in total, plus the 3 from /mandate (D-12).
- Basis: [Code] `src/app/checkout/page.tsx:61-166`; `contracts/FlightEscrow.sol:231-241` (`confirmTicket` releases funds in the same transaction); #14 "map the release step … to the Released event"
- Confidence: High
- Impact: High (decides which steps send real transactions)
- Other options considered: send a transaction for `verify` too (`pqcVerify` is a view function, so sending a transaction is pointless and costs a fee)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.6, #21, #22, #23

### D-17 What should "Fare jumps" show on chain? The request says "money does not move".
- Branch: Scenario mapping > Fare jumps
- Answer: The merchant still signs a US$428 quote, and the gate blocks it before `lock`, **sending no transaction**. In Simulated mode there is a fake transaction "Backup on-chain check: overspend rejected". In Live mode it becomes an `eth_call` simulation of `book()`: it carries the 428 quote and an equal value, is sent from the lane's sender, and the screen shows the contract returning `FareOverCap(maxFareWei, priceWei)`, labeled "Live read", with no hash. We also read the owner's on-chain balance once before and once after the check, and the screen shows "Balance unchanged: x QOR". We do not send a real transaction that would revert, because it would cost a fee, and then the money would have moved.
- Basis: [Code] `src/app/checkout/page.tsx:82-89`; `contracts/FlightEscrow.sol:202-203`, `:270` (`WrongPayment` is checked first, then `FareOverCap`)
- Confidence: Medium
- Impact: Medium (read only, no external side effect)
- Other options considered: send a reverting `book()` to get an explorer link (costs a fee, violates "money does not move"); check nothing (loses the on-chain evidence)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.6, #22

### D-18 How does "Booking fails" refund on chain? `refund()` or `cancel()`?
- Branch: Scenario mapping > Booking fails
- Answer: Use **`cancel()`**. The flow: `lock` really locks the funds → `order` simulates a Duffel failure → the merchant signs `CancelProof{bookingId, reasonCode: 1}` (1 means offer_no_longer_available) → the `cancel()` transaction is sent → the contract emits `Refunded(Cancelled)`. The refund step shows the hash of the `cancel` transaction, and reads the balance of D-10's refund address once to confirm the money came back. `refund()` can be called only after the ticketWindow (at least 60 seconds) expires. That does not suit the Demo's pace, so it is kept only for D-26's cleanup. In both modes, `STEP_META.refund.msg` changes to "`FlightEscrow.cancel()`", because Simulated should imitate the real flow anyway.
- Basis: [Code] `contracts/FlightEscrow.sol:247-264`; `src/lib/booking.ts:12`; `src/app/checkout/page.tsx:101-126`
- Confidence: High
- Impact: High (sends a real refund transaction)
- Other options considered: `refund()` with ticketWindow set to 60 seconds and waiting (the Demo would wait a full minute for nothing)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.6, #18, #23, #25

### D-19 Who sends the transactions for `confirmTicket()` and `cancel()`?
- Branch: Scenario mapping > Submitter of the proof
- Answer: The contract lets anyone call these two functions. The authority comes only from the merchant's signature. So the server sends them with the **agent's coin-60 EOA**. This key matches the sending role planned by #13 `evm:check`, and the merchant's EVM signer does not need extra funding. On screen the actor is still labeled "Merchant", because the signature is the merchant's, and the detail row adds "submitted by agent". The preconditions for this EOA to send EVM transactions (PQC registration, window) are confirmed by the D-11 probe.
- Basis: [Code] `contracts/FlightEscrow.sol:229-254` (neither function checks `msg.sender`); ticket/13 `scripts/evm/check.ts` `SENDING_ROLES = ["owner", "agent"]`
- Confidence: Medium
- Impact: High (sends real transactions)
- Other options considered: send with the merchant's own EVM signer (needs extra funding and window handling); send through `MsgExecuteEVM` (`allowedEvmCalls` allows only `book()`, see D-13)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.3, spec §4.6, #17, #21, #23

### D-20 How are the source badges on screen split? The request says steps with real transactions can no longer be labeled "Simulated tx".
- Branch: On-screen labels > Badges
- Answer: `SourceTag` changes from the original two kinds (real/fake) to four:
  - "Real crypto": a signature or encryption actually computed in the browser.
  - "Live tx · diana": a transaction that is on chain. Clicking it opens the explorer.
  - "Live read": the result of an `eth_call` or REST read-only query.
  - "Simulated tx": a simulated transaction.

  Only a transaction whose code is 0 after broadcast, and (on the authenticator lane) whose execution also succeeded, can be labeled "Live tx". A failed transaction shows the error code returned by the chain and is not labeled "Live tx".
- Basis: [Code] `src/components/ui.tsx:37-39`; `src/app/checkout/page.tsx:21`, `:274`
- Confidence: Medium
- Impact: Medium (affects only the screen, but it is about honest labeling)
- Other options considered: only remove "Simulated tx" without adding new badges (the judges cannot tell which are real)
- Conflict: None
- Status: Active
- Affects: spec §1, spec §2, spec §3, spec §4.7, #18

### D-21 Besides the badges, which other hard-coded "simulated" texts need to follow the mode?
- Branch: On-screen labels > Text
- Answer:
  - The `/checkout` sidebar text "Chain txs are simulated in this demo; signatures are real."
  - The description in the `/ticket` Proofs section, and the `real` flag on the "Escrow payment" and "Payout" rows (change it to depend on whether the transaction itself is live; the "Payout" description becomes "`Released` event · `confirmTicket()`").
  - The WalletModal badge (D-06).
  - The Escrow address in the `/checkout` sidebar (Live mode shows the address from D-02).

  `/drill` is out of scope for this feature. It stays simulated in Live mode, and the original "Transactions are simulated" text is kept.
- Basis: [Code] `grep` results: `src/app/checkout/page.tsx:335`, `src/app/ticket/page.tsx:34-36`, `:98`, `src/components/WalletModal.tsx:71`, `src/app/drill/page.tsx:183`
- Confidence: High
- Impact: Low (text changes only)
- Other options considered: change drill to Live as well (it is step 4 in FLOW's order of connecting real services, not this feature)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.7, spec §6, #21

### D-22 How are the data shapes of `ChainTx` and `BookingStep` extended?
- Branch: On-screen labels > Data shape
- Answer: `ChainTx` gains `source: "simulated" | "live"`, `explorerUrl?: string` and `lane?: "cosmos" | "evm"`. `BookingStep` gains `source?` and `explorerUrl?`. Live read steps also carry `readResult?: string`. `makeTx()` stays and is used only in Simulated mode. Live transaction records are built from API responses. The sessionStorage key stays `flygate-demo-v1`. The new fields all have defaults, and old data is filled in by `initialState()` when restored.
- Basis: [Code] `src/lib/types.ts:79-121`; `src/lib/store.tsx:36`, `:87`
- Confidence: High
- Impact: Low (lives only in the browser's sessionStorage, not a public format)
- Other options considered: bump the key to v2 (would wipe the whole Demo state the presenter has in progress, which is unnecessary)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.7, #18

### D-23 What does a transaction's explorer link look like? Cosmos and EVM transactions have different hash formats. What do we do?
- Branch: On-screen labels > Explorer link
- Answer: Always use `${QORE_EXPLORER_URL}/tx/${hash}`. The base URL comes from `/api/live/status`, and defaults to `https://explore.qore.network`. Cosmos transactions (link, window, `MsgExecuteEVM`) use the Cosmos transaction hash. Plain EVM transactions (`setMandate`, `confirmTicket`, `cancel`) use the 0x hash. Whether the explorer recognizes 0x hashes is confirmed by the D-11 probe. If it does not, use the hash of the Cosmos transaction that contains that EVM transaction. `HashText` becomes a link when it has an `explorerUrl`, and the tooltip reminds the user: "Explorer: switch to Testnet".
- Basis: [Code] `scripts/bootstrap/report.ts:18-21` (the `/tx/{hash}` route has been tested, and we already know to use a cookie to switch to the testnet)
- Confidence: Medium
- Impact: Low (the link format can be changed at any time)
- Other options considered: use the SDK's `explorerTxUrl` (needs explorerUrl set in the network config first; the result is the same with one more layer of config)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.7, #17, #18

### D-24 Where does the Live/Simulated switch go? Which is the default?
- Branch: Switch and fallback > Position and default
- Answer: Put it in the "Chain" section of the Demo console (PresenterPanel), as a two-segment Simulated/Live toggle stored in `DemoState.mode`. **The default is Simulated.** When `/api/live/status` reports unavailable, the Live option is disabled and shows the reason (D-27). In Live mode, the Header gets a small badge "Live · diana", so the judges always know which mode it is.
- Basis: [Assumption] `src/components/PresenterPanel.tsx` already has two presenter settings, scenario and speed, so this is the most natural place
- Confidence: Medium
- Impact: Low (affects only the screen)
- Other options considered: put it in the Header so everyone can see it (would disturb the look of the booking site); use a URL parameter `?live=1` (disappears on refresh and is easy to forget)
- Conflict: None
- Status: Active
- Affects: spec §2, spec §3, spec §4.8, #19

### D-25 Can the mode be switched mid-flow? What happens to a mandate that is already signed?
- Branch: Switch and fallback > Switch timing
- Answer: The switch is locked while a booking is in progress or while the signing window is open. `SignedMandate` gains a `mode` field. After the mode is switched, if `/checkout` finds `signed.mode !== state.mode`, it shows the empty state "Re-sign your mandate in Live mode". It will not use a simulated mandate to send real transactions. Reset demo keeps the mode, like the other presenter settings, so the presenter does not have to switch again every time.
- Basis: [Assumption] `src/lib/store.tsx:120-124` (the current reset clears all state back to its initial values)
- Confidence: Medium
- Impact: Medium (keeps simulated mandates and real transactions from mixing)
- Other options considered: automatically sign a Live mandate on switch (would send transactions without the presenter noticing); also reset the mode to Simulated on Reset (the presenter easily forgets to switch back)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.4, spec §4.8, #19, #20

### D-26 When the testnet has problems, how do we "switch back to simulated and finish the Demo as usual"? What if money is already locked in the contract?
- Branch: Switch and fallback > Fallback behavior
- Answer: **No silent automatic fallback.** When a Live step hits a 30-second timeout, an RPC error or a revert, that step is marked failed and shows the on-chain error code. The callout offers a button, "Finish in Simulated mode". Pressing it switches to Simulated and continues from the failed step to the end. The later steps are labeled "Simulated tx", and steps already on chain keep "Live tx". /mandate does the same, offering "Sign in Simulated mode instead" on failure. If the failure happens after `lock` succeeded, the money in the contract stays in the Locked state. The screen must show the bookingId and the hint "Refunds after the ticket window". We also add `pnpm live:sweep`, which finds bookings that are past their deadline and still Locked, and calls `refund()` on each. The money always goes back to the owner.
- Basis: [Assumption] The request only says "switch back to simulated" and does not say whether it is automatic or manual. The contract's `refund()` can be called by anyone (`contracts/FlightEscrow.sol:258-264`)
- Confidence: Medium
- Impact: High (money can get stuck in the contract, and the cleanup also sends real transactions)
- Other options considered: automatically and silently switch to simulated on failure (the judges would think the later steps are real too); stop on failure and do not let the Demo continue (violates the request)
- Conflict: None
- Status: Active
- Affects: spec §1, spec §2, spec §3, spec §4.8, spec §7, #20, #24, #25

### D-27 What does `/api/live/status` check before it judges Live available?
- Branch: Switch and fallback > Availability check
- Answer:
  - `LIVE_MODE=on`.
  - All three mnemonics are present.
  - All of D-02's contract address checks pass.
  - The EVM chain id is 9800.
  - The merchant's `pqcKeyStatus` returns registered, algorithmId 1 and possessionProven true, and the public key matches the one derived from the merchant mnemonic.
  - The owner's balance is enough to pay for one cap-priced ticket plus fees.
  - The relayer and the signer that sends transactions both have a balance.

  The result is cached for 30 seconds and returns only public addresses and failure reasons. When reading, retries on rate limits reuse bootstrap's `retrying`.
- Basis: [Code] ticket/13 `scripts/evm/check.ts` (precedent for the same set of checks); `scripts/bootstrap/chain.ts:46-64`
- Confidence: High
- Impact: Medium (read only, no writes)
- Other options considered: check only the contract address (when the balance is not enough, it fails only at `book()`)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.8, #19

### D-28 React StrictMode runs effects twice in development, and there are also refreshes and repeated clicks. Could a broadcast be sent twice?
- Branch: Idempotency and cross-round > Duplicate broadcast
- Answer: Three layers of defense. (1) **Broadcasts are never retried.** Only reads can be retried, reusing bootstrap's rule. (2) The server keeps an idempotency table in memory keyed by `(step, bookingId)`. When the same key comes in again, it returns the previous result directly and does not resend. `bookingId` can be computed from the quote before sending (`bookingId()` in `escrow.ts`). (3) The client stores each step's running state and the bookingId in sessionStorage. After a refresh, it asks the server for the booking's current state (derived from the `Booked`, `Released` and `Refunded` events) instead of sending again.
- Basis: [Code] `scripts/bootstrap/chain.ts:52-56` ("Never wrap a broadcast"); `src/app/checkout/page.tsx:181-186` (the effect cleanup only sets a `cancelled` flag, which cannot stop a fetch that was already sent); `src/lib/escrow.ts:130-133`
- Confidence: High
- Impact: High (a duplicate send means a duplicate payment, or a rejected one that still costs fees)
- Other options considered: rely only on a client-side flag (StrictMode and multiple tabs both defeat it)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.9, spec §5, #20, #21, #24

### D-29 The contract's `ticketsUsed` is kept when a mandate is reset, and there is no query function. In the Demo's second round, `book()` fails with `TicketQuotaExhausted`. What do we do?
- Branch: Idempotency and cross-round > Ticket quota
- Answer: Each time a mandate is signed in Live mode, the server computes the number of tickets this agent address has used so far, `used`, starting from `FLIGHT_ESCROW_DEPLOY_BLOCK`. For `book()` on the EOA lane, it queries the `Booked` event with `eth_getLogs`. A `book()` on the authenticator lane (`MsgExecuteEVM`) leaves no log that `eth_getLogs` can find. So it also uses the Cosmos tx search (`message.sender=<owner qor1>`) to read the `MsgExecuteEVM` transactions the owner account executed successfully, and works out the bookingId from the `book()` calldata. The two sets are merged and deduplicated, then the ones already `Refunded` are subtracted. The on-chain `maxTickets` is set to `used + mandate.maxTickets`, and the screen still shows "1 ticket". If the logs or transaction history cannot be queried (for example the RPC limits the query range, or the node has deleted old blocks), Live signing fails right away and explains why. Do not guess a number. The booking-state query (#24) finds authenticator-lane bookings the same way.
- Original answer: Each time a mandate is signed in Live mode, the server uses `eth_getLogs` from `FLIGHT_ESCROW_DEPLOY_BLOCK` to find this agent address's `Booked` events, subtracts the ones already `Refunded`, and computes the number of tickets used so far, `used`. The on-chain `maxTickets` is set to `used + mandate.maxTickets`, and the screen still shows "1 ticket". This way each Demo round can buy exactly `mandate.maxTickets` more tickets, and the claim "cannot buy twice" still holds. If the logs cannot be queried (for example the RPC limits the query range), Live signing fails right away and explains why. Do not guess a number.
- Basis: [Measured] On diana, the authenticator lane's `book()` (tx `BECF62A7…`, block 10782379) has no `Booked` that `eth_getLogs` can find, so the next round's `book()` (tx `956D47E9…`) reverted with `TicketQuotaExhausted(1)`. Original basis [Assumption]: `contracts/FlightEscrow.sol:111` (`ticketsUsed` is kept on reset), `:126` (`mandates` is internal, with no getter), `:216-217`
- Confidence: High (after the correction, verified read-only on diana: `used = 1`, and the 11/26 booking is found as `Released`)
- Impact: High (writes the on-chain mandate data; a wrong count lets the agent buy too many or none)
- Other options considered: ask #7 to add a `ticketsUsed(agent)` view function (needs a change to the already tested contract, which is cross-feature); use a new owner account for every Demo round (needs the faucet again); set the on-chain `maxTickets` to a very large number (makes the on-chain ticket limit ineffective)
- Conflict: None
- Status: Corrected
- Affects: spec §3, spec §4.4, spec §7, #20, commit 880cb36 (Live: count and find book() calls sent through the linked agent key)

### D-30 How long do Live transactions wait? How do we keep the Demo's pace and animation speed?
- Branch: Idempotency and cross-round > Waiting and pace
- Answer: Every transaction counts as complete only once it is on chain (the SDK waits after broadcast; diana produces a block about every second). Each step keeps the original minimum animation time from `wait()`, so the pace on screen is about the same as Simulated. Each step waits at most 30 seconds, and on timeout it enters D-26's fallback flow. In Live mode, the Speed setting affects only the animation, not the on-chain wait time.
- Basis: [Docs] `docs/FLOW.md` "diana testnet measurements" (block time about 1.03 seconds); #2 user story 21
- Confidence: High
- Impact: Low (affects only the on-screen pace)
- Other options considered: do not wait for on-chain inclusion and show the hash once broadcast (the screen would be wrong if the transaction fails later)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.9, #20, #21, #24

### D-31 The request says to "rewrite `src/lib/chain.ts` and change UI components as little as possible". How is the code structure split?
- Branch: Code structure > Module boundary
- Answer: `src/lib/chain.ts` keeps only what is also safe to use in the browser: constants, `shortAddr`, the simulation helpers, plus a `ChainPort` interface that provides the operations `setupMandate`, `lockFunds`, `confirmTicket`, `cancelBooking`, `checkFareCap` and `status`. The interface has two implementations: `simulatedChain` uses `makeTx`; `liveChain` uses fetch to call `/api/live/*`. Pages get the matching implementation from `state.mode`, and the `checkout` and `mandate` pages change only the chain-related cases in their `switch`. The server side lives in `src/server/live/` (D-07). It may import the pure functions in `src/lib/escrow.ts` and `scripts/bootstrap/chain.ts`, but it **must not** import `scripts/bootstrap/env.ts`, because that file generates and writes mnemonics.
- Basis: [Code] `src/lib/chain.ts`; `src/app/checkout/page.tsx:61-166`; `src/app/mandate/page.tsx:40-61`; `scripts/bootstrap/env.ts:58-93` (`loadEnv` writes files)
- Confidence: Medium
- Impact: Medium (decides the code structure, but only within this feature's scope)
- Other options considered: each page fetches its own API directly (the mode checks would be scattered across pages); load the whole SDK into the browser with a dynamic `import()` (violates D-05)
- Conflict: None
- Status: Active
- Affects: spec §4.2, spec §4.10, #18, #19

### D-32 Which ML-DSA-87 key does the merchant use in Live mode to sign the quote and the various proofs?
- Branch: Code structure > Merchant key
- Answer: Use the key pair derived by `derivePqcCanonical(merchantQor1, MERCHANT_MNEMONIC)`, which is the one bootstrap registered on chain and `pqcKeyStatus` can look up. When signing, pass its secretKey directly to `signMessage` in `src/lib/escrow.ts`. **Do not use** `merchantKeys(seed)`, which is only for the fixed seed in ffi tests. The D-11 probe must confirm that a noble signature can be verified by the public key found on chain (call `verifyMessage`, and do an `eth_call` to `pqcVerify`).
- Basis: [Code] `src/lib/escrow.ts:154-169`; `scripts/bootstrap/chain.ts:40-44`; ticket/13 `scripts/evm/check.ts` (compares the `pqcKeyStatus` public key against the result of `derivePqcCanonical`)
- Confidence: Medium
- Impact: High (with the wrong key, every `book()` fails with `InvalidSignature`)
- Other options considered: add a separate `MERCHANT_MLDSA_SEED` (#13 explicitly dropped this approach)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.3, spec §4.5, #17, #21

### D-33 There is no testnet we can put in CI. How do we test?
- Branch: Testing and out of scope > Test strategy
- Answer:
  - (1) Use `node:test` with `tsx --test`, following ticket/13's `test:scripts` style, to test pure functions: Offer/Mandate mapping to contract structs, US$ to wei/uqor conversion, the scenario-mapped step and call lists, and explorer URLs.
  - (2) Write a `FakeChain` that implements the server-side chain interface, to test the route handler flows: Ticketed makes exactly 2 broadcasts, Fare jumps makes 0 broadcasts and 1 read, Booking fails is `book` plus `cancel`, sending the same idempotency key twice broadcasts only once, and a missing contract address reports unavailable.
  - (3) Contract behavior is left to the Foundry tests in #9–#12, and this feature does not repeat them.
  - (4) `pnpm check:bundle` (D-07).
  - (5) Manual acceptance: a diana runbook, running each of the three scenarios once and recording the explorer links in FLOW.md. This is Part B of D-01 and does not go into CI.
- Basis: [Docs] #7 Testing Decisions (only one automated seam, with test doubles only at the boundary); `package.json` (`test:scripts`) in ticket/13 commit `2cfbfc1`
- Confidence: Medium
- Impact: Medium (decides how tests are written, with no effect on runtime behavior)
- Other options considered: start a local anvil test chain (no PQC precompile, so `book()` cannot run); hit diana in CI (rate limits, and it needs the faucet)
- Conflict: None
- Status: Active
- Affects: spec §3, spec §4.10, spec §5, spec §7, #19, #26

### D-34 What is explicitly out of scope for this feature?
- Branch: Testing and out of scope > Out of scope
- Answer:
  - Real attack transactions in `/drill`, and on-chain revocation of the agent (`revokeMandate`, `MsgRevokeAuthenticator`).
  - The Duffel API and Claude parsing.
  - Real QoreX wallet integration.
  - Mainnet.
  - ERC-20.
  - Changes to the FlightEscrow contract.
  - A Demo flow that uses `refund()` for expiry refunds (only the cleanup script from D-26).
- Basis: [Docs] `docs/FLOW.md` "Order of connecting real services", steps 3 to 5; `docs/features/live-checkout/request.md`
- Confidence: High
- Impact: Low (only draws the scope line)
- Other options considered: make drill's revocation real while we are at it (would grow the scope, and the revoke and relink flow needs separate design)
- Conflict: None
- Status: Active
- Affects: spec §6, no matching ticket (out of scope, see spec §6)
