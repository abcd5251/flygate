---
status: accepted
---

# Offers come from Duffel test mode and are priced again when quoted; no fallback to demo data

Status: Accepted (#33).

The agent's offers used to be eight hard-coded flights, so "the agent compares fares" was a claim nobody could check. Now the agent searches Duffel's flights API in test mode: the server derives every search from the owner's on-chain mandate (city codes, cabin, adults, one search per day of the window, at most 7 days) and runs it only for the browser holding the mandate's session key, so no one can use FlyGate's Duffel token as a free API. Duffel prices offers in the airline's currency; the server converts them to whole US$, rounded up, with a fixed rate table (`FX_USD_RATES` overrides it) and drops offers in any other currency, because the gate, the mandate's cap and the on-chain price are all in US$. At checkout the browser sends only the offer id: the server asks Duffel for that offer again and signs the merchant's quote from Duffel's answer, so a stale or edited price in the browser can't be booked, and an offer Duffel no longer sells is refused before anything is signed. When Duffel is unreachable or the token is missing the search fails visibly; there are no stand-in offers, since mixing made-up flights into a Live run would undo the point. Test mode costs nothing and returns real airlines' sandbox fares plus Duffel Airways (ZZ), its own test airline; no ticket is real. Considered: cache search results on the server (breaks across serverless instances and still trusts a stale price), trust the price the browser sends (lets a tampered page book anything under the cap), Duffel live mode (real money, account review) and the demo inventory as a fallback (hides outages behind fake data).
