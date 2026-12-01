# hold-and-approve: original request (the user's own words, translated)

> I'm building an agent, so shouldn't it work like this: I enter my conditions, and the agent runs in the background. It starts looking for flights that match my needs. Once it finds one, it holds the seat with a small amount, then automatically sends an email to my Gmail (so there needs to be a field to enter my email address). When I get the email, I click the link. That takes me to the ticket view and to the final step of signing the transaction, the http://localhost:3000/mandate page. That flow seems more natural, right? The agent plans it, holds the seat for you at the end, and doesn't spend your money carelessly. Money is only really spent after you click the link in the email and confirm.

## Decisions after discussion (2026-11-30)

| Question | Decision |
|---|---|
| How to hold the seat | No small charge. Use a Duffel hold order, which holds the seat for free. FlyGate does not custody the owner's money (ADR-0003). Charging a small amount would mean signing something up front, which brings back "sign first, ask questions later". |
| Old flow | Replaced. The "sign a mandate, deposit a budget, agent places the order itself" route is removed. |
| Infrastructure | State is stored in local files, the background task runs inside the `next dev` process, and emails are sent with Resend (`RESEND_API_KEY`). Serverless deployment is not supported for now. |
| Scope | The user did not answer. Write the design first (this folder plus ADR-0005), then implement once it is confirmed. |
