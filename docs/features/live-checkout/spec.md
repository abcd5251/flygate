# live-checkout spec

> GitHub issue: #16 https://github.com/abcd5251/flygate/issues/16 (label `ready-for-agent`)
> This is a copy of the issue body; the issue is the source of truth.

> Base branch: `develop`. Working branch `feat/live-checkout`, grown from the local `feat/flight-escrow`. When done, open a PR back into `develop` (no automatic merge).
>
> **Dependencies (not merged)**:
> - PR #8 `chore/diana-bootstrap` (bootstrap of the three accounts, ML-DSA-87 registration; this feature needs those three accounts and `OWNER_MNEMONIC` / `AGENT_MNEMONIC` / `MERCHANT_MNEMONIC`).
> - `feat/flight-escrow` (#7, tickets #9–#14): the branch is currently only local and not pushed to origin. **The FlightEscrow contract is not deployed yet (#14 not done), so there is no contract address.** The EVM key helper from ticket/13 is also not merged into `feat/flight-escrow` yet.
> - Merge order: #8 → `feat/flight-escrow` → `feat/live-checkout`.
>
> **Two-part delivery (D-01)**: **Part A (this PR)**: the Live adapter layer, server-side routes, the Live/Simulated switch, label rewrites, the refund mechanism, and automated tests that do not depend on the testnet. **Part B (after #14 is deployed and e2e has run)**: run the three scenarios on diana for real, and record the explorer links in the flow doc. The request's done criterion "every on-chain step has a transaction that can be looked up in a block explorer" is part B acceptance. Until part B is done, the PR description must state clearly that this item has not been accepted yet.
>
> Decision record: `docs/features/live-checkout/decisions.md` (D-01 to D-34); ADR-0001 (server-side signing), ADR-0002 (agent orders from the owner account, Proposed).
>
> Basis: D-01, D-03, D-04

## §1 Problem Statement

Among FlyGate's 8 gates, the chain-related steps (authorization binding, opening a window, locking funds, ticketing and release, refund) are all simulated today. `makeTx()` produces random hashes, and the screen labels them "Simulated tx". When a judge asks "is the on-chain part real?", we have no explorer link to show. QoreChain also expects the agent to really act on-chain.

From the presenter's view: in the Demo I want judges to see real transaction hashes and explorer links they can open, and for "Fare jumps" the money really does not move, and for "Booking fails" the money really is refunded. But the testnet may rate limit, time out, or fail, so I can't let the Demo hang on stage. I also can't let the screen call a simulated step real.

From the owner's view: the Demo has no real QoreX wallet, and the server will send real transactions with my account. I need to be sure the mnemonic never reaches the browser or git, and that even if the agent's key leaks, it can only call `book()` within the spending rules I set.

Basis: D-01, D-05, D-06, D-20, D-26

## §2 Solution

Add a **Live/Simulated switch** to the Demo console (default Simulated). In Live mode:

- **/mandate (authorization stage)**: the browser still does the real ML-DSA-87 signing and ML-KEM encryption. After that, the Next.js server sends three real transactions in order on the owner's behalf: `linkAuthenticatorMsgs` (binds the agent key and the spending rules to the owner account, allowing only `FlightEscrow.book()`) → `openEvmWindowMsg` (a **Scoped window** allowing only FlightEscrow) → `setMandate` (the **on-chain mandate**).
- **/checkout (gate stage)**:
  - Ticketed: `lock` goes through `MsgExecuteEVM` → `book()`, and the money comes from the owner account. `proof` sends the merchant-signed `confirmTicket()`, which releases funds in the same transaction, and `release` shows the same hash (the `Released` event).
  - Fare jumps: no transaction is sent. It simulates `book()` with `eth_call` and gets `FareOverCap` (a **Live read**), and reads the balance before and after to prove the money did not move.
  - Booking fails: `lock` really locks the funds. After the Duffel simulation fails, it sends the merchant-signed `cancel()` to refund right away, and reads the refund address balance to prove the money came back.
- Each real transaction step is labeled "Live tx · diana" and links to the explorer. Read-only queries are labeled "Live read". Only steps that are still simulated are labeled "Simulated tx".
- When the testnet has problems, the failed step is honestly marked failed and shows the on-chain error code. The presenter presses "Finish in Simulated mode" and the run continues in simulation from the failed step. Steps already on-chain keep "Live tx". When money is stuck in the contract, `pnpm live:sweep` returns it to the owner afterward.
- When the contract has no address (#14 not deployed), Live is disabled with the reason shown, and the Demo still runs to the end in Simulated.

All on-chain signing happens on the server (Route Handlers). The browser never touches the SDK or the keys (ADR-0001).

Basis: D-01, D-02, D-05, D-06, D-09, D-12, D-13, D-16, D-17, D-18, D-20, D-24, D-26

## §3 User Stories

**Authorization stage (/mandate)**

1. As a presenter, I want the server to really send the link, window, and `setMandate` transactions when I sign the mandate in Live mode, so that judges can see on the explorer that the authorization is really on-chain.
2. As an owner, I want the agent's coin-60 key bound to my account as an authenticator, so that the agent can order on my behalf but cannot spend my money freely.
3. As an owner, I want the spending rule's `allowedEvmCalls` to allow only FlightEscrow's `book()` selector, so that even if the agent key leaks it cannot call `setMandate` or `revokeMandate` to raise its own limit.
4. As an owner, I want the per-transaction limit to equal the ticket price cap and the daily limit to equal the per-transaction limit times the number of tickets, so that the agent can spend at most the amount I authorized.
5. As an owner, I want the authenticator's expiry time to equal the mandate's expiry time, so that the agent's permission ends automatically.
6. As an owner, I want to open a window that allows only FlightEscrow, limits the number of transactions and the total amount, and lasts about 1 hour at most, so that the EVM transactions my account can send are narrowed to what this Demo needs.
7. As an owner, I want every spending-rule update to send the complete set, so that a whole-batch replacement does not delete rules by accident.
8. As an owner, I want the screen to honestly show that the payment address (owner account qor1/0x) and the refund address (owner EVM address 0x) are two different addresses, so that I know where the money comes from and where it is refunded to.
9. As a presenter, I want the on-chain `maxTickets` to be computed automatically as "tickets already used + tickets this time" when I sign the mandate in the second Demo round, so that the second round does not fail with `TicketQuotaExhausted` while the screen still shows "1 ticket".
10. As a presenter, I want Live signing to fail outright and explain why when the used ticket count cannot be found, so that the system does not guess a number and write it on-chain.
11. As a presenter, I want the WalletModal to say "Demo owner key (server)" in Live mode, so that what I tell the judges is true: the on-chain transactions are signed by the Demo owner key on the server, not a real wallet.
12. As a presenter, I want a "Sign in Simulated mode instead" option when a Live step of /mandate fails, so that the Demo can continue.
13. As a presenter, I want the description in the rules table for "Scoped window" to change to what it actually restricts if the probe proves the window does not govern `MsgExecuteEVM`, so that the screen does not overstate the window's protection.

**Gate stage (/checkout)**

14. As a presenter, I want the Ticketed scenario's `lock` and `proof` to each send one real transaction, so that judges can see the lock and the release on the explorer.
15. As an owner, I want `book()` to be sent through `MsgExecuteEVM` from the 0x address of my account, so that the ticket money really comes out of my wallet and not the agent's own money.
16. As a presenter, I want the `release` step to show the same hash as `proof` and say "`Released` event · `confirmTicket()`", so that the screen matches the fact that the contract releases funds in the same transaction.
17. As a presenter, I want the `verify` step to do an `eth_call` to the `pqcVerify` precompile and label it "Live read", so that judges see the signature was verified on-chain without paying one more fee.
18. As a merchant, I want the quote, TicketProof, and CancelProof to all be signed with the ML-DSA-87 key that my bootstrap registered on-chain, so that the contract can verify them with the public key it reads from `pqcKeyStatus`.
19. As a presenter, I want the Fare jumps scenario to send no transaction and instead show the `FareOverCap` the contract returns through `eth_call`, so that I can prove the contract also blocks it, and that the money did not move (not even a fee was spent).
20. As an owner, I want my on-chain balance read once before and once after Fare jumps and "Balance unchanged" shown, so that "money did not move" has on-chain evidence.
21. As a presenter, I want the Booking fails scenario to first really lock funds, then send `cancel()` with the merchant-signed CancelProof to refund right away, so that judges see the money go in and come back, without waiting for the ticket window to expire.
22. As an owner, I want the refund address balance read once after Booking fails, so that "money refunded" has on-chain evidence.
23. As a merchant, I want `confirmTicket()` and `cancel()` to be submitted by the agent's EOA, with the authority coming only from my signature, so that my EVM signer does not need extra funding.
24. As a presenter, I want the actor of these two steps to still be labeled "Merchant", with the detail row adding "submitted by agent", so that the screen makes clear who signed and who submitted.
25. As a presenter, I want the screen to still show US$389, with "≈ 3.89 QOR on diana" next to it, so that the booking site looks the same and the owner's balance of about 60 QOR can afford it.

**Labels and links**

26. As a judge, I want each step clearly labeled "Real crypto", "Live tx · diana", "Live read", or "Simulated tx", so that I can tell which ones are real.
27. As a judge, I want clicking the "Live tx" hash to open the explorer, so that I can verify it myself.
28. As a judge, I want failed or failed-execution transactions not to be labeled "Live tx" and to show the on-chain error code instead, so that the screen does not describe a failure as a success.
29. As a presenter, I want the hard-coded "simulated" text in the /checkout sidebar, the /ticket Proofs section, and the WalletModal to change with the mode, so that there is no self-contradicting text in Live mode.
30. As a presenter, I want the Escrow address in the /checkout sidebar to show the real contract address in Live mode, so that the address judges see is the same one on the explorer.
31. As a presenter, I want the tooltip of the explorer link to remind "Explorer: switch to Testnet", so that judges know to switch to the testnet after opening it.

**Switching and fallback**

32. As a presenter, I want the switch placed in the "Chain" section of the PresenterPanel and defaulting to Simulated, so that the Demo can run to the end even with no setup.
33. As a presenter, I want a small "Live · diana" badge in the Header in Live mode, so that judges always know which mode it is.
34. As a presenter, I want the switch to be disabled with the reason shown when Live is unavailable (for example "Live unavailable: FlightEscrow not deployed"), so that I know where the problem is before going on stage.
35. As a presenter, I want the switch locked while a booking is in progress or the signing window is open, so that the mode does not change in the middle of a flow.
36. As an owner, I want a mandate signed in Simulated mode not to be usable for real transactions in Live mode, with the screen asking "Re-sign your mandate in Live mode", so that simulated data and real transactions do not get mixed.
37. As a presenter, I want Reset demo to keep the current mode, so that I don't have to switch again each time I start over.
38. As a presenter, I want a Live step that hits a 30-second timeout, an RPC error, or a revert to be marked failed, show the error code, and offer "Finish in Simulated mode", so that the Demo can still run to the end, without silently presenting the later simulated steps as real.
39. As an owner, I want the screen to show the bookingId and hint "Refunds after the ticket window" when a failure happens after `lock` succeeded, so that I know the money is temporarily locked in the contract and will be refunded later.
40. As a developer, I want `pnpm live:sweep` to find bookings that are past their deadline and still Locked and call `refund()` on each, so that stuck money always goes back to the owner.

**Availability, security, and idempotency**

41. As a presenter, I want `/api/live/status` to check `LIVE_MODE`, the three mnemonics, the contract address and code, EVM chain id 9800, the merchant PQC key, and each account's balance, so that Live can be chosen only when it can really run.
42. As a developer, I want the contract address read from a server environment variable, and Live mode to never use a fake address as a default, so that no transaction is sent to a contract that does not exist.
43. As an owner, I want the mnemonics to exist only in the server environment, and the build to fail outright if a Live module is imported into the client, so that keys never enter the browser bundle.
44. As a developer, I want `pnpm check:bundle` to scan the static files after build and fail if it finds key or SDK signature strings, so that a mistaken import is always stopped.
45. As an owner, I want the Live routes enabled only when `LIVE_MODE=on` and to return 404 otherwise, so that the server does not become a signing service anyone can use.
46. As an owner, I want the routes to accept only structured parameters such as `offerId`, `scenario`, and `bookingId`, with calldata, amounts, and payees all built by the server itself, so that the client cannot make the server sign an arbitrary transaction.
47. As an owner, I want broadcasts never retried and the server to be idempotent on `(step, bookingId)`, so that StrictMode, repeated clicks, and multiple tabs cannot cause duplicate payments.
48. As a presenter, I want a step in progress after a reload to ask the server for the on-chain state of that booking instead of sending again, so that a page reload does not resend a transaction.
49. As a presenter, I want each Live transaction to count as done only once it is on-chain, but with an animation pace similar to Simulated, so that the Demo does not slow down and the screen does not show success before a transaction fails.
50. As a developer, I want the first ticket to be the diana probe script `pnpm live:probe`, so that `MsgExecuteEVM`'s `msg.sender`, the preconditions of the coin-60 signer, the selector rules, and whether the explorer recognizes 0x hashes are verified before writing the whole flow.
51. As a developer, I want the send path to keep an `authenticator` / `eoa` setting point, so that when the probe proves the authenticator lane does not work, we can fall back to the EOA lane verified in #14.
52. As a developer, I want automated tests that do not depend on the testnet, using a fake chain to verify the number of broadcasts and the idempotency of the three scenarios, so that CI does not need to hit diana.

Basis: D-02, D-05 to D-30, D-32, D-33

## §4 Implementation Decisions

### §4.1 Delivery boundary, contract address, and dependencies

- Delivered in two parts, see the note at the top. The part A PR does not claim "every on-chain step has a transaction on the explorer". That item is part B acceptance.
- The contract address is read from the server environment variable `FLIGHT_ESCROW_ADDRESS`. Also add `FLIGHT_ESCROW_DEPLOY_BLOCK` (used by §4.4 to query logs). The example env file gets these two blank fields. Live is judged unavailable in any of these cases: not set, not a valid 0x address, `eth_getCode` is empty, or the EVM chain id is not 9800.
- Live mode must not use the fake escrow address in the browser constants as a default. This feature **does not change** that constant. Simulated mode keeps using it as a placeholder address.
- Overlap with #14: the description text of the release and refund steps directly adopts the wording of #14/#7 (release: "`Released` event · `confirmTicket()`"; failure refund: "`FlightEscrow.cancel()`"). Whoever merges first, the other side adopts the same text when merging. The PR description must list this overlap.
- The EVM key helper from ticket/13 (the coin-60 signer for each role) is merged in after it lands in `feat/flight-escrow`, with no copied code.

Basis: D-01, D-02, D-03, D-04

### §4.2 Key boundary and where signing happens

- **All Live on-chain signing is done in the Next.js Route Handlers (Node runtime)**, with keys derived from the server environment variables `OWNER_MNEMONIC`, `AGENT_MNEMONIC`, and `MERCHANT_MNEMONIC`, never with a `NEXT_PUBLIC_` prefix. The browser never imports `@qorechain/sdk`. The browser keeps only the existing Demo ML-DSA-87 signing and ML-KEM encryption ("Real crypto"). See ADR-0001.
- The owner has no real wallet: the WalletModal interface is unchanged, and the first two steps still do real signing and encryption in the browser. The later on-chain transactions are signed by the server with `OWNER_MNEMONIC`, standing in for a QoreX wallet. In Live mode the badge becomes "Demo owner key (server)".
- Three defenses against leaks: (1) the server-side Live modules are gathered in one server-only directory, and each module starts with `import "server-only"` (add the `server-only` package), so the build fails if the client imports one by mistake; (2) add `pnpm check:bundle`: after `next build`, scan the client static output and fail if the signature strings `MNEMONIC`, `qorechain-evm-auth`, or `@qorechain/sdk` appear; (3) `.env*` stays out of git, and only an example file that lists variable names is allowed. API responses return only public data (addresses, hashes, error codes).
- Abuse protection: the Live routes are enabled only when `LIVE_MODE=on`, otherwise always 404. Live is used only on the presenter's local `pnpm dev` / `pnpm start` and is not deployed to a public host. The routes accept only structured parameters (`offerId`, `scenario`, `bookingId`), and the quote, calldata, amounts, and payees are all built by the server from the Demo offers and the mandate.
- Server-side Live modules may import the shared encoding module and the pure functions of bootstrap, but **must not** import bootstrap's env-file read/write module (it generates and writes mnemonics).

Basis: D-05, D-06, D-07, D-08, D-31

### §4.3 Account topology and send path (lane)

- **`book()` goes through `MsgExecuteEVM` on the authenticator lane** (**Linked agent key**):
  - The agent key is the coin-60 secp256k1 key of the agent mnemonic, bound by its 20-byte ETH address (scheme `secp256k1`, ownership proof made with `signAuthenticatorLinkEip191`).
  - The agent signs `evmAuthSignBytesV2`. The digest version is confirmed with `resolveEvmAuthDigestVersion`, and the nonce is read with `fetchAuthNonce`.
  - The **Relayer** is the agent's bootstrap account (coin-118 qor1, with ML-DSA-87 registered and a balance). It does the hybrid signing and pays the fee.
  - The contract call is sent from the owner account's 0x address, and `msg.value` comes out of the owner's wallet.
  - After broadcasting, always call `assertAuthenticatorExecutionsSucceeded` (code 0 can still be a failed execution).
- **`setMandate(agent, mandate)` is sent by the owner's coin-60 EVM signer as an ordinary EVM transaction**, with the `agent` parameter set to the owner account's 0x address (that is, `book()`'s `msg.sender`). The owner recorded by the contract (the refund destination) is the owner's EVM signer. The screen shows two lines: "Pay: owner account qor1…/0x…" and "Refund: owner EVM address 0x…", both labeled "your wallet". Acceptance for "money refunded" compares the balance of the refund address. See ADR-0002.
- **`confirmTicket()` and `cancel()` are sent by the agent's coin-60 EOA** (the contract does not check `msg.sender`, and the authority comes from the merchant's signature).
- **The diana probe is the first ticket**: `pnpm live:probe` uses small transactions and a temporary probe contract (or the #14 contract) to confirm: (1) the `msg.sender` of `MsgExecuteEVM`; (2) the preconditions for a coin-60 signer to send EVM transactions (PQC registration, window); (3) whether `allowedEvmCalls` with a selector takes effect; (4) whether the explorer recognizes 0x EVM transaction hashes; (5) whether merchant signatures produced by noble can be verified with the on-chain public key (`eth_call` of `verifyMessage` and `pqcVerify`). Results are written into the "diana testnet test records" in the flow doc.
- The adapter layer keeps a `lane: "authenticator" | "eoa"` setting point. If the probe proves the authenticator lane does not work, fall back to the EOA lane (the agent's coin-60 EOA calls `book()` directly), the screen is labeled "agent EOA", and the PR description explains why it deviates from the request. The probe results may overturn this section and the window setup in §4.4.

Basis: D-09, D-10, D-11, D-19, D-32

### §4.4 The three transactions of the authorization stage (/mandate)

- The transaction order is fixed: link (Cosmos transaction) → open window (Cosmos transaction) → `setMandate` (EVM transaction). Opening a window advances the EVM nonce, so the EVM transaction is signed after it.
- **`linkAuthenticatorMsgs`**: `owner` is the owner's qor1 and `account` is omitted. `scheme` is `secp256k1`, and `pubkey` is the agent's 20-byte ETH address. `permissions = ["evm"]`. `expiryUnix` equals the mandate's `expiresAt`. It passes `chainId: "qorechain-diana"` so the SDK validates the ownership proof locally first. Only one `spendingRule` is set: `perTxLimit` = the ticket price cap converted to uqor (§4.5), `dailyLimit` = the amount the agent key has already spent today (UTC) + `perTxLimit × maxTickets` (the on-chain daily total does not reset when rules are replaced; the spent amount is taken from the value of the `MsgExecuteEVM` transactions the owner account executed successfully today, and it fails if it cannot be read, D-13), `allowedEvmCalls = ["0x<escrow>/0x<book() selector>"]` (allows only `book()`, never `setMandate` or `revokeMandate`), `enabled = true`. `MsgUpdateSpendingRules` replaces the whole batch, so each update sends the complete set.
- **`openEvmWindowMsg` (Scoped window)**: the sender is the owner account (qor1). `allowedTargets = [FlightEscrow address]`. `maxTxs = mandate.maxTickets`. `maxValue` = (cap per ticket + max fee) × `maxTickets`, in uqor, always rounded up. `blocks` = min(3,600, number of blocks until the mandate expires). If the probe finds that the window does not govern `MsgExecuteEVM`, still open the window, but change the descriptions of the two rows "Scoped window · allowedTargets/maxTxs" in the /mandate rules table to what it actually restricts.
- **`setMandate`**: see §4.3. The value of the on-chain `maxTickets`: the server counts this agent address's bookings starting from `FLIGHT_ESCROW_DEPLOY_BLOCK`. It takes the `Booked` events found by `eth_getLogs`, plus the `book()` calls of `MsgExecuteEVM` that the owner account executed successfully (logs from the authenticator channel do not appear in `eth_getLogs`, so they are read with a Cosmos tx search), dedupes by bookingId, and subtracts those already `Refunded`, to get `used`. The on-chain `maxTickets = used + mandate.maxTickets`, and the screen still shows the original ticket count. If the logs or transaction records cannot be found (for example the RPC limits the range, or the node has deleted old blocks), Live signing fails outright and explains why, with no guessing.
- `SignedMandate` gets a `mode` field recording which mode it was signed in (§4.8).

Basis: D-10, D-12, D-13, D-25, D-29

### §4.5 Amount conversion and structure mapping

- In Live mode **1 US$ = 0.01 QOR**, adjustable with the server environment variable `LIVE_QOR_PER_USD`. The screen still shows the US$ ticket price, with "≈ x QOR on diana" next to it. The contract's `maxFareWei` and `priceWei`, the spending rule, and the window's uqor amounts all use the same ratio. (This differs from #7's "1 QOR shown as US$1": #7's convention is used only in its own e2e script, and this feature converts only in the Live screens and does not change the contract.)
- The Demo Offer / Mandate maps to the contract's `Quote` / `Mandate`:
  - `offerId` = `keccak256(utf8(offer.id))`.
  - `origin` / `destination` use the mandate's city codes (TPE / TYO), not airport codes.
  - `departDay`, `departFrom`, `departTo` = UTC midnight of the matching date ÷ 86,400.
  - `cabin`: economy 0, premium 1, business 2.
  - `refundable` = `offer.refundable`.
  - `expiresAt` = now + 20 minutes; `ticketWindow` = 600 seconds.
  - `merchant` = the 0x address of the merchant's bootstrap account; `agent` is filled in per §4.3.
  - `mandateHash` = the SHA-256 (32 bytes) computed by the browser when signing the mandate.
  - The on-chain `maxTickets` follows §4.4.
- All encoding goes through the existing shared escrow encoding module, with no second implementation.
- **Merchant key**: use the one derived with `derivePqcCanonical(merchantQor1, MERCHANT_MNEMONIC)` and registered on-chain by bootstrap, and hand its secretKey to the signing function of the shared encoding module. **Do not use** the fixed-seed key function meant only for ffi tests.

Basis: D-14, D-15, D-32

### §4.6 Gate stage: how the three scenarios map to on-chain results

| Step | Ticketed | Fare jumps | Booking fails |
|---|---|---|---|
| quote | The server makes a real ML-DSA-87 signature over the on-chain-format Quote with the merchant key (no transaction sent) | Same as left, price US$428 | Same as Ticketed |
| verify | `eth_call` of `pqcVerify`, Live read | Same as left | Same as left |
| rules | Off-chain gate check | Blocked by the off-chain gate; instead use `eth_call` to simulate `book()` (428 quote, equal value, from the lane's sender) and show `FareOverCap(maxFareWei, priceWei)`, Live read, no hash; read the owner balance before and after and show "Balance unchanged: x QOR" | Off-chain gate passes |
| lock | **Real transaction** `MsgExecuteEVM` → `book()` | Not executed | **Real transaction** `book()` |
| order / ticket | Simulated Duffel and PNR | — | order simulates a Duffel failure |
| proof | **Real transaction**: merchant signs TicketProof, agent EOA sends `confirmTicket()` | — | — |
| release | No separate transaction; shows the proof's hash, "`Released` event" | — | — |
| refund | — | — | **Real transaction**: merchant signs `CancelProof{bookingId, reasonCode: 1}`, agent EOA sends `cancel()`, and the contract emits `Refunded(Cancelled)`; read the refund address balance to confirm the money came back |

- Ticketed has 2 real transactions (plus the 3 from /mandate). Fare jumps has 0 broadcasts. Booking fails is `book` + `cancel`, 2 transactions.
- Fare jumps does not send a real transaction that would revert, because that would cost a fee, which means money moved.
- A failure refund uses `cancel()`, not `refund()`: `refund()` has to wait for the ticket window to expire, so it is kept only for cleanup afterward (§4.8). The refund step description in both modes changes to "`FlightEscrow.cancel()`".
- The actor of `confirmTicket` / `cancel` is labeled "Merchant", with the detail row adding "submitted by agent".

Basis: D-16, D-17, D-18, D-19

### §4.7 Screen labels, data shapes, and explorer links

- `SourceTag` goes from two kinds (real/fake) to four: "Real crypto" (a signature or encryption computed in the browser), "Live tx · diana" (a transaction on-chain, can open the explorer), "Live read" (an `eth_call` or REST read-only query), and "Simulated tx". Only a transaction whose broadcast code is 0, and (on the authenticator lane) whose execution also succeeded, can be labeled "Live tx". A failed transaction shows the on-chain error code.
- Hard-coded text that follows the mode: the /checkout sidebar "Chain txs are simulated in this demo; signatures are real."; the description of the /ticket Proofs section, and the real flag of the "Escrow payment" and "Payout" rows becomes whether that transaction is live (the "Payout" description changes to "`Released` event · `confirmTicket()`"); the WalletModal badge (§4.2); the Escrow address in the /checkout sidebar (Live shows the real address). `/drill` stays simulated, and its original description is kept.
- Data shapes: `ChainTx` gets `source: "simulated" | "live"`, `explorerUrl?`, and `lane?: "cosmos" | "evm"`. `BookingStep` gets `source?` and `explorerUrl?`, and Live read steps also carry `readResult?`. `makeTx()` stays, used only for Simulated. Live transaction records are built from API responses. The sessionStorage key stays `flygate-demo-v1`, the new fields all have defaults, and old data is filled in from the initial state.
- Explorer links are always `${QORE_EXPLORER_URL}/tx/${hash}`, with the base URL provided by `/api/live/status` (default `https://explore.qore.network`). Cosmos transactions (link, window, `MsgExecuteEVM`) use the Cosmos hash. Ordinary EVM transactions (`setMandate`, `confirmTicket`, `cancel`) use the 0x hash. If the explorer does not recognize 0x hashes (confirmed by the probe), use the hash of the Cosmos transaction that contains that EVM transaction instead. When `HashText` has an `explorerUrl` it becomes a link, with the tooltip "Explorer: switch to Testnet".

Basis: D-06, D-20, D-21, D-22, D-23

### §4.8 Live/Simulated switch, availability, and fallback

- The switch sits in the "Chain" section of the PresenterPanel, with two segments Simulated/Live, stored in `DemoState.mode`, **defaulting to Simulated**. In Live mode the Header adds a small "Live · diana" badge.
- The switch is locked while a booking is in progress or the signing window is open. When `/checkout` finds `signed.mode !== state.mode`, it shows the empty state "Re-sign your mandate in Live mode". Reset demo keeps the mode.
- **`/api/live/status`** judges Live available when: `LIVE_MODE=on`; all three mnemonics are present; the contract address check of §4.1 passes; the EVM chain id is 9800; the merchant's `pqcKeyStatus` is registered, algorithmId 1, possessionProven true, and the public key matches the one derived from the merchant mnemonic; the owner balance can pay one maximum-price ticket plus fees; and the relayer and every signer that will send transactions have a balance. The result is cached for 30 seconds and returns only public addresses, the explorer base URL, and failure reasons. Reads that hit rate limits reuse bootstrap's retry approach. When unavailable, the Live option is disabled and the reason is shown (for example "Live unavailable: FlightEscrow not deployed").
- **No silent automatic fallback**. When a Live step hits a 30-second timeout, an RPC error, or a revert, that step is marked failed and shows the on-chain error code. The callout offers "Finish in Simulated mode", and pressing it switches to Simulated and continues from the failed step to the end: later steps are labeled "Simulated tx", and steps already on-chain keep "Live tx". When /mandate fails it offers "Sign in Simulated mode instead".
- If the failure happens after `lock` succeeded: the screen shows the bookingId and the hint "Refunds after the ticket window". Add `pnpm live:sweep`: it finds bookings that are past their deadline and still Locked and calls `refund()` on each, and the money always goes back to the owner.

Basis: D-02, D-24, D-25, D-26, D-27

### §4.9 Idempotency, cross-round state, and pacing

- **Broadcasts are never retried**. Only reads can be retried (reusing bootstrap's rule).
- The server keeps an idempotency table in memory keyed by `(step, bookingId)`. When the same key comes in again, it directly returns the last result and does not resend. The `bookingId` can be computed from the quote before sending (`bookingId()` in the shared encoding module). The three transactions of /mandate are also idempotent with an equivalent key (for example mandate hash + step).
- The client stores each step's running state and bookingId in sessionStorage. After a reload, it asks the server for the state of that booking (derived from the `Booked`, `Released`, and `Refunded` events; the authenticator channel has no queryable `Booked`, so it uses the `MsgExecuteEVM` `book()` calls the owner account executed successfully, D-29) instead of sending again.
- Each transaction counts as done only once it is on-chain (the SDK waits after broadcasting; diana produces a block about every 1 second). Each step keeps its original minimum animation time. Each step waits at most 30 seconds, and a timeout enters the fallback flow of §4.8. Speed affects only the animation in Live mode.

Basis: D-28, D-30

### §4.10 Code structure (module boundaries)

- The browser-side chain module keeps only what is also safe to use in the browser (constants, `shortAddr`, simulation helpers), plus a **`ChainPort` interface**: `setupMandate`, `lockFunds`, `confirmTicket`, `cancelBooking`, `checkFareCap`, `status`. There are two implementations: `simulatedChain` (using `makeTx`) and `liveChain` (fetching `/api/live/*`). Pages get the matching implementation by `state.mode`. The `checkout` and `mandate` pages change only the few chain-related cases in the switch, and leave the UI components as untouched as possible.
- Server side: one server-only **Live service**, whose public operations map one to one to `ChainPort` (setupMandate, lockFunds, confirmTicket, cancelBooking, checkFareCap, status, and querying booking state). Internally it depends on one **server-side chain interface** (broadcast Cosmos messages, send EVM transactions, `eth_call`, `eth_getLogs`, read balances and PQC status). The real implementation uses `@qorechain/sdk` / viem to connect to diana, and tests use `FakeChain`. The Live service receives the chain interface, the config (environment variables), and a clock when it is created. The Route Handlers are just a thin adapter layer that turns HTTP requests into service calls (including the `LIVE_MODE` 404 check and parameter validation).
- Add package scripts: `live:probe`, `live:sweep`, `check:bundle`, and a test command that runs node:test (following ticket/13's `test:scripts`).

Basis: D-07, D-08, D-31, D-33

## §5 Testing Decisions

- **Test seam (assumption, pending user review)**: the only automated seam is the **public operations of the server-side Live service** (§4.10, mapping one to one to `/api/live/*`), and the only test double is a **`FakeChain`** at the boundary (it implements the server-side chain interface, records every broadcast and read, and can be set to return success, revert, timeout, or failed execution). This seam was chosen because it is the highest point that does not touch the Next.js runtime or the testnet: the Route Handlers are just a thin adapter layer, and the browser-side `liveChain` is just a fetch. The user is not present, so this choice was made by the agent per D-33 and is marked as an assumption pending review.
- Good tests assert only externally observable results: the step results the service returns (source, hash, explorer URL, error code), and the list of broadcasts/reads `FakeChain` received with their decoded parameters. They do not assert how internal functions are split.
- Required cases (through the same seam):
  - Ticketed: exactly 2 broadcasts (`book` through `MsgExecuteEVM`, `confirmTicket` through the EOA), and release returns the same hash as proof.
  - Fare jumps: 0 broadcasts, 1 `eth_call` of `book()` (returns `FareOverCap`), and 1 balance read before and 1 after.
  - Booking fails: 2 broadcasts, `book` + `cancel`, with CancelProof's reasonCode being 1.
  - /mandate: the order link → window → `setMandate`; the spending rule's `allowedEvmCalls` contains only the `book()` selector; `perTxLimit`, `dailyLimit`, window `maxValue`, and `blocks` are computed per §4.4; on-chain `maxTickets = used + mandate.maxTickets`; fails instead of guessing when logs cannot be found.
  - Mapping and conversion (asserted on the calldata `FakeChain` received): US$389 → the `priceWei` of 3.89 QOR, city codes, unix day, cabin, `offerId`, `ticketWindow` 600.
  - Sending the same idempotency key twice broadcasts only once; a failed broadcast is not retried.
  - A failed execution (code 0 but authenticator execution failed) is not labeled "Live tx" and carries the error code; a timeout returns failed.
  - `status`: reports unavailable with the reason when the contract address is missing / invalid / has no code, the chain id is wrong, the merchant key does not match, or the balance is insufficient; the response contains no key material.
- If a pure function (for example the explorer URL or the US$ conversion) is hard to observe through the seam, it may be tested directly with node:test (D-33 (1)), but no new seam is opened for that.
- Test tooling: `node:test` + `tsx --test`, following ticket/13's `test:scripts`. Because the first line of a Live module is `import "server-only"`, tests must run with the `react-server` export condition (or an equivalent setting) so it resolves to an empty module.
- `pnpm check:bundle` (§4.2) is a build-level check, not a code seam.
- Contract behavior is left to the Foundry tests of #9–#12, and this feature does not repeat them.
- Prior art: #7's Foundry tests (test doubles only at the boundary: mock precompiles), the TS encoding cross-checks in `contracts/test/ffi`, and ticket/13's node:test script tests.
- Manual acceptance (not in CI, D-01 part B): a diana runbook, running each of the three scenarios once, with explorer links recorded in the flow doc. The `pnpm live:probe` results are recorded in the same place.

Basis: D-01, D-07, D-11, D-28, D-33

## §6 Out of Scope

- Real attack transactions in `/drill`; revoking the agent on-chain (`revokeMandate`, `MsgRevokeAuthenticator`). `/drill` stays simulated in Live mode.
- The Duffel API and Claude parsing (the order and ticket steps stay simulated).
- Real QoreX wallet integration.
- Mainnet and ERC-20.
- Changing the FlightEscrow contract (including adding a `ticketsUsed` query function or changing the refund target).
- A Demo flow using the overdue refund of `refund()` (only the `pnpm live:sweep` cleanup script is built).
- Changing the fake escrow address in the browser constants, and deploying the contract (that belongs to #14).
- Deploying Live to a public host.

Basis: D-03, D-08, D-21, D-34

## §7 Further Notes

- **Part B acceptance (after #14 is deployed)**: set `FLIGHT_ESCROW_ADDRESS` / `FLIGHT_ESCROW_DEPLOY_BLOCK`, run `pnpm live:probe`, run the three scenarios on diana per the runbook, confirm every on-chain step has a transaction that can be found on the explorer, that Fare jumps leaves the money untouched and Booking fails refunds it, and record this in the flow doc.
- **Decisions to review first**: the cross-feature conflicts D-03 (overlaps with #14's frontend scope) and D-14 (differs from #7's "1 QOR = US$1"); the assumption x high-impact ones D-06, D-08, D-10, D-11, D-26, D-29. ADR-0001 and ADR-0002 are both Proposed.
- **What the probe may overturn**: the lane and `msg.sender` in §4.3, whom the window is opened on in §4.4, and the 0x hash link in §4.7. If the probe results differ from this spec during implementation, the probe wins, explain it in the PR description, and update the decisions with /revise-decision if needed.
- The test seam (§5) is the agent's assumption, pending user review.
- Where the existing SDK docs are (implementation reference, not a decision): the EVM lane, `executeEvmMsg`, `linkAuthenticatorMsgs`, `assertAuthenticatorExecutionsSucceeded`, `SpendingRule`, and `OpenEvmWindowParams` in the `@qorechain/sdk` type definitions.
- For Next.js 16's Route Handlers, environment variables, and server-only rules, the in-repo `node_modules/next/dist/docs/` is the source of truth.

Basis: D-01, D-03, D-06, D-08, D-10, D-11, D-14, D-26, D-29, D-33
