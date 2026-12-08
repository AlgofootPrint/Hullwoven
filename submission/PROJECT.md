# Hullwoven — Evidence before liquidity

**Track:** 01 — Busan RWA (marine). Draft; entrant to confirm the track and form fields against official rules.

**One sentence:** Hullwoven decides whether a marine repair holdback is clean enough to assign: three signatures, fail-closed checks and a defect reserve. Each assigned claim then becomes one non-transferable Solana claim token: Solana refuses a second one from any desk key, because the assign-once slot is derived from the buyer's key, and the buyer's and surveyor's signers refuse to co-sign one as well.

## Problem

After a repair is accepted, the yard's guarantee obligation keeps running. BIMCO's standard ship-repair contract, REPAIRCON, runs the guarantee period from completion of the work; the period is negotiated, and the 2018 sample form uses 12 months ([BIMCO REPAIRCON 2018](https://www.bimco.org/contracts-and-clauses/bimco-contracts/repaircon-2018)). Money tied to that window is earned but not yet usable. In Korea, mid-sized yards and their suppliers are under real cash pressure: for example, Daesun Shipbuilding, which has a repair yard in Busan's Yeongdo district, warned suppliers of late payments and sought bank protection ([Splash247](https://splash247.com/korean-shipyard-seeks-bank-protection/)). Busan alone lists 44 certified ship-repair companies ([WeBUSAN directory](https://www.webusan.com/index.nm?menuCd=41); the listing is undated).

A funder who could bridge that gap faces three questions: did the buyer accept this exact amount, is a defect open, and has this claim already been sold? Hullwoven answers all three before any money is involved.

*Not yet validated:* actual holdback percentages in Busan repair contracts (the 10% here is illustrative), customer demand, and pricing. Next step: interviews with 3–5 Yeongdo repair yards and one trade-finance lender (see `submission/INTERVIEWS.md`).

## Working prototype

- Four signed packets for one fictitious work order. Only the clean one passes. An inflated amount, missing buyer consent or an open defect notice is each refused, and the desk names the failed check.
- An integer-won split. Of an ₩18,000,000 holdback, ₩900,000 stays with the supplier as a defect reserve, a purchaser would pay ₩16,200,000 today, and the supplier nets ₩16,029,000 after a 1% fee. If there is no defect, ₩17,100,000 is collectible at warranty end. The ₩900,000 difference is a flat discount on an at-risk claim, not a rate or a yield.
- One SQLite receipt per claim. A second attempt is refused, and eight simultaneous requests create one receipt. Receipts download as JSON and verify offline with `npm run verify`.
- The entire interface is available in English and Korean.

## Solana's role

Every assigned claim can be registered on Solana in one atomic transaction:

- an account derived from the buyer's key and the claim ID, which the buyer must sign for. Solana refuses to create it twice, whichever desk key sends the second registration, and the buyer's and surveyor's signers refuse to co-sign it again too, so a claim can't be assigned twice.
- exactly one **non-transferable Token-2022 claim token**, held by the purchaser with its supply fixed at 1. The buyer and surveyor who signed the packet must co-sign the registration, and only they together (a 2-of-2 Token-2022 multisig made for that claim) can freeze it on a defect or burn it at warranty end. The desk cannot issue, freeze or burn it alone.
- a memo binding the receipt and terms hashes.

The server reports success only after re-reading the chain state. The registry uses only existing Solana programs; no custom deployment is needed. **Status: the full lifecycle was executed on devnet.** Register, freeze, thaw and burn all ran on-chain. Solana's own programs rejected a second registration, a desk-only freeze, a buyer-only freeze, a burn while frozen, and a second burn. The desk server holds only the desk key: the buyer and surveyor each sign in their own signer process, which rebuilds every transaction and signs only an exact match (in the demo all three signer processes run on one computer; see SECURITY.md). The burn closes the record and pays no one. Full table with Explorer links in README → Live devnet proof.

## Busan relevance and business hypothesis

Busan has a large ship-repair and marine-services economy. Possible users are repair suppliers who want earlier liquidity, buyers who want a clean record of consent, and funders who want claims they can verify. A plausible model is a per-claim servicing fee (1% in the illustrative terms). None of this is validated: there are no customer interviews, partnerships or pricing evidence.

## Boundaries

Fictitious data only. No funds move and no securities or legal assignment are created. The one devnet claim token is a non-transferable, valueless record, not a tradeable asset. Each party's signer process generates and holds its own key, all on one demo computer. Signatures do not prove the physical repair.

## Entrant to complete

**Repository:** https://github.com/AlgofootPrint/Hullwoven. Team, eligibility, video URL, AI-assistance disclosure and any required format must follow the official form. The app is not deployed (it runs locally), and nothing has been submitted yet.
