# Entrant submission checklist

Done locally:

- [x] Product pivoted to the holdback claim desk; old retrofit code moved out of the repository.
- [x] Build passes; 83 unit/API tests and 12 browser tests (including Axe WCAG 2.2 AA, EN/KO) pass.
- [x] Fresh walkthrough video recorded and checked for decodable, distinct frames.
- [x] Docs describe only current behaviour and limits.
- [x] On-chain claim registry (assign-once slot + non-transferable Token-2022 claim token) built and unit-tested.
- [x] Registry executed on devnet with a per-claim 2-of-2 buyer + surveyor authority bound to the packet keys: register (three signers), chain-rejected second registration, chain-rejected desk-only and buyer-only freeze, co-signed freeze, thaw and burn, chain-rejected burn while frozen and second redeem (README → Live devnet proof).
- [ ] Customer/market evidence for Busan repair holdbacks.
- [x] Final independent review score at or above the team's bar.

Before submitting:

- [ ] Read the official form, criteria, deadline time and video limits (Discord). Do not rely on this file.
- [ ] Confirm team eligibility and availability for the Busan final if selected.
- [x] Review every public file; run `npm test -- --privacy` before any commit or push.
- [ ] Decide repository visibility and licence; fill in AI-assistance disclosure if asked.
- [x] Repository published: https://github.com/AlgofootPrint/Hullwoven (public URL added to PROJECT.md).
- [ ] Upload the walkthrough video where the form requires and add its URL.
