# Demo storyboard — about 2 minutes (provisional; trim to the official limit)

The official video length and format are not yet confirmed. The recorded silent walkthrough is in `test-results/evidence/demo/hullwoven-walkthrough.webm` (regenerate it with `npm test -- --demo`). Keep the "Illustrative fixture" and "No funds moved" labels visible. Do not claim a Solana confirmation unless a real matching transaction exists.

| Time | Screen | Narration |
|---|---|---|
| 0–10s | Hero + work-order ticket | The repair is signed off. The last 10% waits a year. ₩18 million of earned cash, held against defects. |
| 10–20s | How it works | Three parties sign one packet. Eight checks. One receipt. Every party and amount here is fictitious. |
| 20–35s | Case B → Verify | This packet is properly signed, but it claims a million won more than the buyer accepted. Blocked. |
| 35–45s | Case D → Verify | The buyer has raised a defect. The claim freezes. Nothing can be recorded. |
| 45–62s | Case A → Verify → split | Clean claim: 8 of 8. Five percent stays with the supplier as a defect reserve. The supplier could receive ₩16,029,000 today. The discount is at risk, not a yield. |
| 62–74s | Record → receipt | One receipt, hash-chained and downloadable. No funds move. It verifies offline. |
| 74–90s | Register on Solana devnet | One transaction, co-signed by the buyer and surveyor who signed the packet: an assign-once slot, this claim's own 2-of-2 authority, and exactly one non-transferable claim token for the purchaser. The desk cannot do this alone, and it re-reads the chain before saying yes. |
| 90–100s | Uphold defect → freeze | The buyer finds a defect and the surveyor upholds it. Only the two of them together can freeze the claim token; on devnet Solana rejected a desk-only and a buyer-only freeze. |
| 100–110s | Explorer: the rejected second registration | We forced a second registration onto devnet. Solana itself refused it: account already in use. |
| 110–120s | Korean toggle → Boundaries | Fully bilingual. No money moves on-chain; the token records who holds the claim. Evidence before liquidity. |
