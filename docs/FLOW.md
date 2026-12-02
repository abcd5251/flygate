# FlyGate Overall Flow Design

> ⚠️ **The flow has changed (ADR-0005, hold-and-approve)**: it is now "enter trip details + email on the home page → the agent searches in the background and holds a seat for free with a Duffel hold → sends an email → click the link to see the ticket → sign a one-time authorization for this ticket only at `/mandate` → `/checkout` locks the funds, pays the hold order in full, issues the ticket, and releases the funds". `/search` has been removed. See `docs/features/hold-and-approve/spec.md` for the design. The flow diagram and the demo script below have not all been rewritten yet.

> The web UI is entirely in English. This document is for the team, and button names match the English text on the pages.

> Goal: judges understand three things within 3 minutes.
> 1. The AI really can book a ticket for you.
> 2. Every payment is controlled by on-chain rules.
> 3. Even if a private key is stolen or quantum computers arrive, the money cannot be taken.

## Design principles

| Principle | How |
|---|---|
| **Look like a real booking site** | The layout follows the familiar OTA style: blue main visual, white search card, left sidebar, date and price row, flight list, blue prices. Judges understand it without learning anything. |
| **Make the invisible gate visible** | After signing, an "authorization status bar" stays at the top (spent / limit / expiry / agent key status). Every flight card shows its gate result at the bottom. Booking is shown as a step-by-step "gate progress". |
| **AI understands, code decides** | The screen has two roles. Blue is the **Agent**, which understands the request and ranks flights. Green is the **gate**, which uses fixed code and on-chain rules to decide whether a purchase is allowed. The activity log on the right says who did what. |
| **Every "something goes wrong" case has a screen** | A fare change is blocked by the gate; a failed booking is refunded automatically; a leaked private key has an attack drill. These three parts are what beat other entries. ⚠️ **Removed**: none of the three are in the app anymore. The attack drill was removed in c2dfc35 (launch build). The Fare jumps (fare change) and Booking fails (booking failure) scenarios were removed in #33. |
| **Be honest about what is real** | Signing and encryption are actually computed in the browser and tagged with a purple "Real crypto". The FlightEscrow contract is really deployed on diana; the checkout page is tagged "Real · diana" and links to the explorer. The transaction hashes shown on the page are still simulated and tagged with a gray "Simulated tx". |

## Six screens

| # | Path | Screen | What judges should see | Scoring criteria |
|---|---|---|---|---|
| 1 | `/` | Home search | One sentence "Taipei to Tokyo, Dec 20, economy, refundable, max $400" is split into fields automatically, and 6 on-chain rules appear below in real time | Clarity, originality |
| 2 | `/mandate` | Sign mandate | The mandate is drawn as a boarding pass. A table explains which QoreChain mechanism each condition maps to. The QoreX wallet signs with ML-DSA-87 and encrypts the passport with ML-KEM-1024 | QoreChain tech, post-quantum correctness |
| 3 | `/search` | Agent price comparison | 8 offers go through the gate one by one. Non-refundable, over the cap, business class, and wrong date are all blocked, with the reason written out. The agent picks one of the flights that passed, explains why, then counts down 5 seconds and books automatically | Works as described, AI understands / code decides |
| 4 | `/checkout` | Gate run | 8 checks are ticked off one by one: merchant signs quote → `pqcVerify` → rule check → lock funds → Duffel order → issue ticket → ticketing proof → release funds | Works as described, QoreChain tech |
| 5 | `/ticket` | E-ticket | Booking reference and a boarding-pass-style e-ticket, with 8 independently verifiable proofs listed below | Clarity |
| 6 | `/drill` | Key leak drill | Using the leaked agent key, launch 5 attacks (including Q-Day). All are blocked on-chain. You revoke the agent with one ML-DSA-87 signature, and the 6th attack fails too | Post-quantum correctness, originality |

## Flow diagram

```mermaid
sequenceDiagram
    actor U as You (QoreX)
    participant A as FlyGate Agent
    participant G as Gate (rule engine)
    participant M as Merchant service
    participant D as Duffel test mode
    participant C as QoreChain(FlightEscrow)

    U->>C: Sign the mandate with ML-DSA-87: bind the agent key, spending rules, scoped window
    U->>M: Passport data encrypted with ML-KEM-1024
    A->>M: Request offers
    M->>D: offer request
    D-->>M: 8 offers
    M-->>A: Offers
    A->>G: Check each one (price, refund, cabin, date, route)
    G-->>A: 4 passed, 4 blocked
    A->>A: Rank the flights that passed, pick ZZ 101
    M-->>A: Quote signed with ML-DSA-87
    A->>C: MsgExecuteEVM → FlightEscrow.book()
    C->>C: pqcVerify checks the merchant signature, checks the cap, locks the funds
    M->>D: Create the order (decrypt passport)
    D-->>M: Booking reference
    M->>C: Ticketing proof signed with ML-DSA-87
    C->>M: Release funds only after verifying
```

Failure branches:

- **Fare change**: the merchant quote becomes US$428, the rule check fails, and the agent stops before payment. The screen offers "Book FA 802 · US$389 instead" and "Back to search".
- **Booking failure**: the money is already locked in the contract, but the Duffel order fails, so the contract refunds automatically. The screen offers "Search again".

> ⚠️ **Removed**: neither of the two branches above is in the app anymore (the Fare jumps (fare change) and Booking fails (booking failure) scenarios were removed in #33). FlightEscrow's `FareOverCap`, `cancel()`, and `refund()` are still in the contract. Bookings whose ticketing timed out are refunded with `pnpm live:sweep`, which calls `refund()`. The refund flow for real booking failures will be redone in #34.

## State machine

```
Draft mandate --sign--> Signed
                        |
                        v
Agent: read mandate -> search -> gate check -> rank -> countdown --> hand off to booking
                                                  \-pause-> you choose
                        |
                        v
Booking: quote -> verify signature -> rules -fail-> Blocked (money untouched)
                                        |
                                        v
                                  lock funds -> order -fail-> Refund (money returned)
                                                   |
                                                   v
                                    issue ticket -> ticketing proof -> release funds --> Ticketed
```

> ⚠️ **Removed**: the "Blocked (money untouched)" and "Refund (money returned)" branches no longer have a screen in the app (the Fare jumps (fare change) and Booking fails (booking failure) scenarios were removed in #33).

State is kept in `src/lib/store.tsx` and saved to sessionStorage, so refreshing the page does not interrupt the demo.

## Demo console (for the presenter)

> ⚠️ **Removed**: the Demo console (scenarios, speed, jump, reset) was removed entirely in c2dfc35 (launch build). The content below is for reference only.

The blue round button at the bottom right, or press **D** on the keyboard.

- **Next booking scenario**: Ticketed / Fare jumps / Booking fails. After one trigger it goes back to Ticketed automatically, so you can continue with a rebooking demo.
- **Speed**: 1× for recording, 2× when live and short on time.
- **Jump to**: jump straight to any screen.
- **Reset demo**: clear the state and go back to the home page.

## How to click through the 3-minute demo

> ⚠️ **This script is out of date**: the Demo console and the attack drill (`/drill`) were removed in c2dfc35, and the Fare jumps (fare change) and Booking fails (booking failure) scenarios were removed in #33. The three segments at 1:15–2:40 in the table below can no longer be followed, so the script needs a rewrite.

Before starting: select "Fare jumps" in the console first. That way one run shows both "blocked" and "rebooked successfully".

| Time | Action | Screen |
|---|---|---|
| 0:00–0:20 | Click nothing on the home page; talk about the pain point | `/` |
| 0:20–0:45 | Parse → Create mandate → Sign with QoreX → Sign | `/` → `/mandate` |
| 0:45–1:15 | Let the agent book; it searches prices, passes the gate, ranks, and counts down to book by itself | `/search` |
| 1:15–1:50 | ~~The merchant quote rises to US$428, the gate blocks it, money untouched → Book FA 802 · US$389 instead →~~ all 8 checks pass → jumps to the e-ticket automatically (⚠️ the price-rise scenario was removed) | `/checkout` → `/ticket` |
| 1:50–2:05 | ~~Play a pre-recorded 10-second clip of "booking fails, automatic refund" (recorded by choosing "Booking fails" in the console)~~ (⚠️ the booking-failure scenario was removed) | Recording |
| 2:05–2:40 | ~~Start breach drill → Start attack → Revoke agent (ML-DSA-87) → Attack again with old key~~(⚠️ the attack drill was removed in c2dfc35) | ~~`/drill`~~ |
| 2:40–3:00 | Go back to the Proofs section of the e-ticket page to close | `/ticket#proofs` |

~~When recording, set the console animation speed to 1×; switch to 2× if time runs short live.~~ (the console was removed)

## What is real and what is simulated

| Item | Now | How to connect the real service |
|---|---|---|
| ML-DSA-87 signatures (mandate, quote, ticketing proof, revocation) | **Real**, `@noble/post-quantum` runs in the browser | The owner signs with the QoreX wallet instead; the merchant key lives on the merchant server |
| `pqcVerify` verification | **Real algorithm**, verified in the browser | Change it so the FlightEscrow contract calls the precompile `0x…0a01` |
| ML-KEM-1024 passport encryption | **Real**, KEM + AES-256-GCM | Register the merchant KEM public key on-chain with `MsgRegisterKEMKey` |
| Gate rule check | **Real**, `src/lib/gate.ts` | Keep it, and check again inside the contract |
| One-sentence parsing | Rule-based parsing (`parseIntent`) | Replace with Claude; the parsed result still goes through the same gate |
| Flight offers | **Real (Duffel test mode)**: `POST /api/live/offers` searches once per day based on the signed mandate (up to 7 days) and returns sandbox offers from real airlines plus Duffel Airways; at checkout the server fetches the offer from Duffel again before signing (ADR-0004) | — |
| Order, booking reference | **Real (Duffel test mode)**: the agent creates a hold order to hold the seat; after `book()` locks the funds, the merchant pays in full with `POST /air/payments`, and the booking reference is the one Duffel returns (ADR-0005) | — |
| Lock funds (`book()`, `pqcVerify` checks the merchant quote) | **Real (diana)**: [book](https://explore.qore.network/tx/0x68557823256ccc7a0b01f8b7814de520ae66998574fec8df5a7d879c823e0a2c), 351,734 gas | The page shows `FlightEscrow` [`0xAEF0d6a8…CE10`](https://explore.qore.network/address/0xAEF0d6a8B85A9a95091818c3142B8b065C7fCE10) (Real · diana); the transaction hashes are still simulated |
| Release funds (`confirmTicket()` verifies the ticketing proof and emits `Released`) | **Real (diana)**: [confirmTicket](https://explore.qore.network/tx/0xe8050f43da7c493cd40d1dfcf468e5f0d20ee1960912c1ec6d9924790ba5e971), 238,661 gas, the merchant receives 1 QOR | Same as above |
| Refund (`cancel()` with the merchant's failure proof; `refund()` on timeout) | **Real (diana)**: [book](https://explore.qore.network/tx/0x1c3d97028798fdd7d1c59a2b4e618f175d2fe351b0fab2b8e7dc52835f491565) → [cancel](https://explore.qore.network/tx/0x830326a3215b838fcf00ffbdfbfe6a39a8f87d6613c10cfbfcfc208f9eb40717) (243,690 gas); [book](https://explore.qore.network/tx/0xf73140e3e3c6fb08c14d63710d1702bea8f7b48815ce355b9e96783906db9540) → wait 120 seconds → [refund](https://explore.qore.network/tx/0x1e17565c5ee8d038c1d76589fbbdc2777aed214bccca00d03f0b85571bca5d95) (50,112 gas); both refunds go back to the owner | Same as above |
| Other on-chain transactions (bind the agent key, spending rules) | Simulated; the transaction hashes are random values | `@qorechain/sdk`: `linkAuthenticatorMsgs` |
| Attack error codes | Taken from the QoreChain docs | Actually send the attack transactions on the diana testnet |

## Order for connecting real services

QoreChain requires the agent to really act on-chain, so replace the simulation in this order:

1. **On-chain part** (`src/lib/chain.ts`): create three diana accounts for the owner, the agent, and the merchant; register ML-DSA-87 with `ensurePqcRegistered`; bind the agent key and spending rules with `linkAuthenticatorMsgs`; open a scoped window with `openEvmWindowMsg`.
2. ~~**FlightEscrow contract**: `book()` calls `pqcVerify` to check the merchant quote and lock the funds; `confirmTicket()` verifies the ticketing proof and releases the funds; `refund()` refunds on timeout or failure. Write tests with Foundry.~~ **Done**: deployed on diana at [`0xAEF0d6a8B85A9a95091818c3142B8b065C7fCE10`](https://explore.qore.network/address/0xAEF0d6a8B85A9a95091818c3142B8b065C7fCE10) ([deployment tx](https://explore.qore.network/tx/0x45559abede2aba2ebba1cfe6566c0fa96cdfb20b31bbdab74ae991726502e4c5); block 10664415; [setMandate](https://explore.qore.network/tx/0x02d1605f7d54bbc8df2ca78b19ba8713a6ca6639f4ec1786f19f6e7255553d4c)), and all three outcomes have been run on the testnet. The mandate is keyed by (owner, agent): whoever calls `setMandate` writes only their own slot, the merchant signs `owner` into the quote, and refunds go back to it. On-chain preparation for this round: the agent signer was topped up by only the difference, 1.722955 QOR ([bank send](https://explore.qore.network/tx/42A7A3A1101F815A20F1BDF150118BED03EBD6F3D4536A609BEFD787E5F30A26)); owner [EVM window](https://explore.qore.network/tx/C0DB65EAF0D5B6F38B88487137C0D4C0F5A153F62E4F617F40211EC18D21B47C) (2 transactions, only enough for the gas of deploy + setMandate); agent [EVM window](https://explore.qore.network/tx/EA5D9E79F5A2016A61894E508FE678285CA46C5A7AC082A5AD0E4D139CDD19DD) (6 transactions, 3 × 1 QOR + gas, can only call the new contract); both windows are 900 blocks (about 15 minutes). The record is in `deployments/diana.json`; to rerun, use `pnpm escrow:deploy` and `pnpm escrow:e2e`.

   **Superseded**: the first version [`0x7e9eCaBf…D97C`](https://explore.qore.network/address/0x7e9eCaBf07fAde561d4022A53ca7865c7531D97C) ([deployment](https://explore.qore.network/tx/0x1c246db3ab6b4c90c7fd0b12e3dc0707a241d4d00d9b1cf3b9dbfc7902bd3a9f); block 10662861) made the first caller of `setMandate` the permanent owner of the agent, which can be front-run, so it was replaced. Its three outcomes: [book](https://explore.qore.network/tx/0xe1e2d8823921c4c6887846000c565f35eaa1e22ccf0a6b251c4c503f4ec6a542) → [confirmTicket](https://explore.qore.network/tx/0xe2b5472ae2a4868beee1579f6dc1c4a35c4c9d9ea161e781beb67728b9763549); [book](https://explore.qore.network/tx/0x13e9ae56fd461ff852e2da1e07d78134aa755c2e136744fabd6b54a3364a8e53) → [cancel](https://explore.qore.network/tx/0x427a462c072396b584baa7ccb6423c87d864f3e69d0bac8aa5fc9e1bf3fa71b1); [book](https://explore.qore.network/tx/0x885a27e40fd0426167a3258f670eeb54527fe422e348d90add8e14cfe148bda8) → [refund](https://explore.qore.network/tx/0x1c0088f2f3bd4750d827da6774ef22957e9c6e585d4ee7454528d8420aa81dd6). The record is in `superseded` in `deployments/diana.json`.

   Contract tests: run `pnpm install` first, then `forge test` directly. ffi is on by default, and `contracts/test/ffi` calls `node_modules/.bin/tsx scripts/escrow-ffi.ts` to cross-check with a real ML-DSA-87 that `src/lib/escrow.ts` and the contract sign the same bytes. If you have not installed the packages first, these tests fail.
3. **Duffel**: ~~add `src/app/api/offers/route.ts` and `src/app/api/orders/route.ts`~~ Search is **done** (#33, `/api/live/offers`, ADR-0004); for ordering see #34. The key lives only in the server env variable `DUFFEL_TEST_TOKEN`; check it with `pnpm duffel:search`.
4. **Attack drill**: change `runOne()` to really send transactions with the agent key, and show the error code the chain returns directly.
5. **Claude**: replace `parseIntent()` with Claude, and let Claude also produce the ranking reasons. The gate and the contract do not change.

## diana testnet test log

Tested on 2026-11-24 with `@qorechain/sdk@0.14.0`. Later work can reuse this directly without checking again.

**Browser bundling result: it can be bundled.** Outside the repo, esbuild 0.28.2 with `--bundle --platform=browser --format=esm` bundled a small file that imports and calls `createClient`, `generateMnemonic`, `deriveNativeAccount`, `derivePqcCanonical`, `directSignerFromPrivateKey`, `client.connectTx`, and `fetchPqcStatus`:

- It succeeded with zero errors and zero warnings, and needs no Node built-in module polyfill (no `node:` / `fs` / `crypto` imports).
- Size: 5.8 MB unminified, 2.9 MB minified, about 560 KB gzipped. Most of it is `cosmjs-types`, the SDK itself, and `viem`. If the frontend uses it, it must use dynamic `import()` and keep it out of the first screen.
- `Buffer` and `process.versions` in the code are both guarded by `typeof` checks, so the browser takes the `atob` / `btoa` branch. The only unguarded one is `setPaginationParams` in `cosmjs-types` (reached only by paginated queries with `pagination.key`); handle it separately if it is used.
- Only bundling was verified; it has not been run in a real browser. Owner signing can stay in the frontend, and the agent / merchant keys stay on the server as planned.

**Testnet facts:**

| Item | Measured |
|---|---|
| Faucet | Manual only: `dashboard.qorechain.io/faucet`; requires a dashboard login and has no public API; 100 QOR per account and per address every 24 hours |
| Block time | About 1.03 seconds (mainnet about 3.1 seconds), chain v3.2.6, proof of ownership already supported |
| Public endpoints | `rpc-testnet.qore.host`, `api-testnet.qore.host`, and `evm-testnet.qore.host` are rate-limited per IP, so scripts must retry |
| PQC status query | REST `GET {rest}/qorechain/pqc/v1/account/{address}` (SDK `fetchPqcStatus`); the public endpoints do not offer `qor_*` JSON-RPC |
| Accounts on the EVM side | The bootstrap account (coin 118) is, on the EVM side, the 20 bytes of the qor1 address as hex: the balance is the same, and `pqcKeyStatus` (eth_call 0x…0A02) can also look up its ML-DSA-87 key. But no EVM private key can send transactions from this address (the EVM sender is keccak(pubkey)). So each role has two EVM addresses: the account (merchant address, receiving payment, key lookup) and the signer (the coin-60 key from the same mnemonic, used to send deploy / setMandate / book, which must be funded separately). `pnpm evm:check` is a read-only check, and `scripts/evm/` provides helpers |
| Requirements for EVM transactions | An account that sends EVM transactions must (1) register its own ML-DSA-87 key with a proof of ownership, and (2) first open an EVM window with the hybrid-signed Cosmos transaction `MsgOpenEVMWindow`, which limits the number of blocks, the number of transactions, and the total amount (`maxValue` is in uqor and includes the transfer amount plus each transaction's gasLimit × maxFeePerGas); it can also limit the target contracts (`allowedTargets`). If either is missing, the EVM RPC replies `no usable registered post-quantum key` / `no open EVM authorisation window`. The coin-60 signer signs Cosmos transactions with the SDK's `deriveUnifiedAccount` + `EthNativeSigner` (classical for registration, hybrid for opening a window). Opening a window increases the EVM nonce by one. `scripts/escrow/native.ts` has both steps, and each checks the on-chain state before sending |
| forge broadcast | When `forge script --broadcast` is rejected, it resends by itself ("after 4 attempts"). So deployment uses forge only for simulation, and `scripts/escrow/tx.ts` signs and sends only once; if sending errors out, it checks the receipt and nonce first and does not resend |
| EVM gas (measured) | base fee 100 gwei; current contract: deploy 1,673,638, `setMandate` 140,660, `book` 351,734, `confirmTicket` 238,661, `cancel` 243,690, `refund` 50,112 (first version: deploy 1,661,885, `setMandate` 140,777, `book` 350,823, `confirmTicket` 239,069, `cancel` 243,746, `refund` 50,026). A standalone `pqcVerify` call is estimated at about 312k (including calldata) |

**On-chain behaviors that live-checkout depends on (#17, `pnpm live:probe`):**

Six things that spec §4.3 depends on and that are not yet verified are confirmed one by one by `pnpm live:probe` on diana, using small real transactions and a temporarily deployed `ProbeRecorder` (`contracts/probe/`, which records `msg.sender`, `msg.value`, and the selector). When the script finishes, it writes the conclusions, transaction hashes, and explorer links between the markers below. If a result overturns a decision, it also produces a separate comment for #16. The probe is the source of truth, not the spec.

How to run: first `pnpm bootstrap` (three accounts, ML-DSA-87 registered, owner has a balance), then `pnpm live:probe` (it first lists the transactions it will send and asks for confirmation; for item 5 it asks you to open an explorer link and answer y/n). Broadcasts are never retried; only reads are retried.

<!-- live:probe:start -->
**Not tested yet.** None of the six items below has been run with `pnpm live:probe` on diana:

| # | Item | Conclusion |
|---|---|---|
| 1 | For MsgExecuteEVM (Linked agent key), msg.sender is the owner account 0x, and msg.value comes from the owner account | Not tested |
| 2 | Prerequisites for the coin-60 signer to send a normal EVM transaction (PQC registration, Scoped window) | Not tested |
| 3 | allowedEvmCalls with a selector allows the specified function and blocks other functions | Not tested |
| 4 | The window governs MsgExecuteEVM | Not tested |
| 5 | The explorer recognizes 0x EVM transaction hashes | Not tested |
| 6 | An ML-DSA-87 signature made with the derivePqcCanonical merchant key through the shared escrow module can be verified by the on-chain public key | Not tested |
<!-- live:probe:end -->

## File map

```
src/
  app/
    page.tsx            Home search (one-sentence parsing, gate conditions)
    mandate/page.tsx    Sign mandate (ML-DSA-87, ML-KEM-1024)
    search/page.tsx     Agent price comparison (gate check, ranking, countdown to book)
    checkout/page.tsx   Gate run (8 checks; blocked and refund removed)
    ticket/page.tsx     E-ticket and on-chain proofs
    drill/page.tsx      Key leak drill
  components/           Header, GateBar, FlowSteps, FlightCard, AgentFeed, WalletModal, PresenterPanel…
  lib/
    gate.ts             Gate rules (decide whether a purchase is allowed)
    mandate.ts          Mandate format, one-sentence parsing, rule mapping
    pq.ts               ML-DSA-87 / ML-KEM-1024 (real)
    chain.ts            QoreChain simulation layer (to be replaced by the SDK)
    booking.ts          Gate step definitions
    offers.ts           Demo flight data
    store.tsx           Demo state
```
