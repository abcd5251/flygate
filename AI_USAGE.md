# AI usage

FlyGate was built with AI coding tools. This file says which ones, what they did, and how their work was checked.

## Tools

- **Claude Code** (Anthropic, Claude Opus models) in the terminal: design discussion, implementation, tests, docs and git commits. Commits it wrote carry a `Co-Authored-By: Claude` line.

## What the AI did

- **Design.** Turned the team's ideas into feature specs and architecture decision records (`docs/features/**`, `docs/adr/`). Example: the hold-and-approve flow (ADR-0005) started from a team member's request in Chinese ("the agent should hold the seat first and only spend after I approve by email"); Claude Code proposed options (small deposit vs. Duffel's free hold), the team picked one, and the spec records the choice.
- **Code.** Wrote most of the Next.js app, the server-side trip worker, the Duffel client, the FlightEscrow contract and its Foundry tests, and the scripts that deploy and probe QoreChain diana.
- **Probing the chain.** Wrote and ran probe scripts (`scripts/live/*`) that measured how diana actually behaves (QoreX signing limits, cross-VM calls, EVM windows) before we committed to a design. Results are in `docs/FLOW.md` and the decision records.
- **Docs.** Wrote the README, FLOW, glossary and pitch notes, and translated the docs from Chinese to English.

## What the team did

- Chose the product, the flow and every trade-off in the ADRs.
- Reviewed and ran the code, tested the app in the browser with a real QoreX wallet, and decided what to merge.
- Handled accounts and secrets (Duffel, Resend, wallet mnemonics). The AI never saw or typed them.

## How AI output was checked

- Type checking, linting, unit tests (`pnpm test:live`, Foundry tests for the contract) and a production build run before each commit.
- Claims about QoreChain were measured on diana with the probe scripts instead of trusted from memory.
- Rules the AI must follow are written down in `AGENTS.md` and `CODING_STANDARDS.md` (for example: never retry a chain broadcast or a payment, keep server keys in `server-only` modules).
