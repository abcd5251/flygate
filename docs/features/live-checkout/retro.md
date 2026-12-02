# live-checkout: retro (2026-11-24, before PR #27 review)

This retro was written before the user's review, so the count of overturned decisions for this feature does not exist yet. This retro only suggests improvements to the **environment** (docs, checks, tools). None of these suggestions have been applied yet. They wait for the user's decision.

## Decision statistics (cumulative, from `docs/features/DECISIONS-INDEX.md`)

- Assumptions overturned or corrected so far across all features: **0**. live-checkout is the first feature to go through /ship, and there is no review result yet.
- This feature added 34 decisions: 16 code, 9 docs, 9 assumptions.
  - Assumption x high: 6 (D-06, D-08, D-10, D-11, D-26, D-29)
  - Assumption x medium: 2 (D-02, D-25)
  - Assumption x low: 1 (D-24)
- 2 cross-feature conflicts: D-03 and D-14, both related to flight-escrow (#7/#14).
- The assumptions cluster on one branch: "how diana actually behaves on-chain": the authenticator lane, where refunds go, whether the window governs MsgExecuteEVM, fees, and the explorer format. There is nothing in the repo to check against, and nobody has run `pnpm live:probe` yet.
- Rules suggested for the repo docs (so the next answerer has something to look up):
  1. **QOR / US$ conversion convention**: D-14 conflicts with #7's "1 QOR = US$1". After the user rules on it, write it up as an ADR and add a GLOSSARY entry.
  2. **diana test results**: after the probe runs, record them in the `live:probe` section of `docs/FLOW.md`, and change ADR-0002 from Proposed to Accepted or Rejected.
  3. **Which key signs what**: for the three roles owner/agent/merchant, where each one's qor1 account, coin-60 signer, and PQC key are used. This is now scattered across D-09 to D-13 and ADR-0001/0002. It would be better in one `docs/keys.md`, pointed to from the GLOSSARY.

## Environment improvement candidates (by severity)

### 1. Parallel tickets share registration points, causing manual merges and one real bug (Automated checks / how tickets are split)
- **What happened**: T#22, T#23, and T#24 all edited the same set of registration lines: `CHECKOUT_STEPS`, the dispatcher switch, `ChainPort`, and the `/checkout` runner. I resolved conflicts by hand over two rounds, and review then caught a real bug from the merge (P-2: the refund step got stuck after reload, and "Finish in Simulated mode" also picked the wrong step).
- **Suggestion**: add a ticket-splitting rule in `docs/agents/`: tickets that edit the same registration point must either be made to depend on each other in order, or a prefactor ticket must first turn the registration point into a "one file per step" registry.
- **Add one more check**: add a test in `checkout.test.ts` that asserts every `CHECKOUT_STEPS` entry has a dispatcher case and a recovery rule. If someone misses a hookup later, it goes red right away.

### 2. Client pages have no test harness (Automated checks)
- **What happened**: T#24's reload recovery and fallback logic all live in `src/app/checkout/page.tsx`, with no automated tests, so P-2 could only be caught in review.
- **Suggestion**: add a minimal Playwright (or React Testing Library) test that runs all three scenarios in Simulated mode, plus a "Live fails → Finish in Simulated mode" scenario (using mocked `/api/live/*` responses).

### 3. No `CODING_STANDARDS.md`, so the reviewer can only rely on its own standards (Coding standards)
- **Suggestion**: add `CODING_STANDARDS.md` that contains only the rules to enforce in review. What this review found can go in first:
  - Idempotency keys must be guaranteed unique, not rely on a content hash alone (P-1).
  - Shared helpers go in a shared module. Don't copy private functions (S-1).
  - `src/server/live/**` always has `import "server-only"`.
  - Never retry on-chain broadcasts. Only retry reads.
  - Screen labels must follow `source`, not be hard-coded.
- `AGENTS.md` only gets one line pointing to this file.

### 4. pnpm version: every implementer trips on it again (Information access / Tool economy)
- **What happened**: the global pnpm 9.3.0 rejects `pnpm-workspace.yaml`. `package.json` already pins `packageManager: pnpm@10.20.0`, but corepack is not enabled. The first 3 implementers each spent steps finding this out, and it was only solved after I wrote it into the brief.
- **Suggestion**: the user runs `corepack enable` once on their machine. This is an environment fix and needs no doc change.

### 5. No on-chain behavior to look up, which led to 9 assumptions (Information access)
- **What happened**: the probe can't be run by the agent itself, because it would broadcast with the user's account. The contract is also not yet deployed (#14).
- **Suggestion**:
  - For future chain-related features, have a human run `pnpm live:probe` first and then start /ship, so auto-grill has real test records to look up.
  - When /ship starts and a dependency is not deployed yet, stage 1 should already split the feature into two deliveries (this time D-01 was something auto-grill thought of itself, not something the process requires).

### 6. Rate limits interrupted two sub-agents (Tool economy)
- **What happened**: stage 3 and T#21 both hit the session limit. No work was actually lost: stage 3 was resumed and finished with SendMessage, and T#21 was interrupted only after its commit.
- **Cost**: a single implementer used 100k to 250k tokens. Most of the cost went to re-reading the spec, decisions, and the code of earlier tickets.
- **Suggestion**: the optional exploration step of implement-spec was skipped this time for convenience. Next time, for a feature that uses an unfamiliar SDK, first have an exploration agent save API notes for `@qorechain/sdk` to a shared path outside the repo. The practice this time of "adding handoff notes from earlier tickets to the end of the brief" worked, and can be written into the /ship stage 4 description.

### 7. `tsc --noEmit` fails when run alone (Automated checks, low)
- **What happened**: `LayoutProps` is a type generated only at build time, so every implementer had to explain this again.
- **Suggestion**: add a `typecheck` script to `package.json` that generates the types first and then runs tsc. First check `node_modules/next/dist/docs/` to confirm this version of Next's typegen command.

## Process deviations (/ship itself)

- The four skills to-spec, to-tickets, implement-spec, and retro were not enabled. With the user's consent, I read the SKILL.md files under `~/.claude/plugins/marketplaces/mattpocock/skills/` directly and followed them.
- implement-spec step 3 says to open a draft PR at the start and step 8 marks it ready. This time, following /ship's rule, the PR was only opened in stage 5.
- implement-spec says to merge tickets with a merger subagent. This time the coordinator cherry-picked directly, so that each ticket maps to exactly one commit. The coordinator resolved conflicts by hand.
- The diff of PR #27 includes the code of #8 and flight-escrow, because none of that is merged yet. On push, the commits of `feat/flight-escrow` and `ticket/13` also appeared on origin for the first time.
