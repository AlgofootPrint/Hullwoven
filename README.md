# Hullwoven

**Evidence before liquidity.** A holdback claim desk for marine repair work, built as a prototype for the Busan RWA track of the Busan Blockchain Hackathon 2026.

When a repair job is accepted, the buyer often keeps part of the price back until a warranty period ends. Hullwoven asks one narrow question about that held-back amount: *is this claim clean enough to be assigned to someone else today?* It checks that the supplier, buyer and an independent surveyor signed the same work packet, keeps a defect reserve with the supplier, refuses disputed or already-assigned claims, and writes one verifiable receipt per claim.

Everything in the demo is fictitious: the vessel *Mirae Star*, the yard, the supplier, the buyer, the keys and every amount. No money moves, no security is issued and no legal assignment happens.

![Hullwoven claim desk: the repair is signed off, the last 10% waits a year](docs/screenshots/hero.png)

## Screenshots

| A claim with an open defect notice is refused | A clean, three-way-signed claim passes every check |
|---|---|
| ![Assignment blocked: 7 of 8 checks passed, no open defect notice failed](docs/screenshots/blocked.png) | ![All 8 checks passed: this claim can be assigned once](docs/screenshots/verified.png) |
| **Registered on Solana devnet:** assign-once slot, one non-transferable claim token, 2-of-2 buyer + surveyor authority, chain state re-read | **Defect upheld:** buyer and surveyor co-sign a freeze, so the claim token cannot be redeemed |
| ![Solana claim registry panel after registration on devnet](docs/screenshots/registered.png) | ![Claim token frozen on-chain as a defect hold](docs/screenshots/frozen.png) |

<p align="center"><img src="docs/screenshots/mobile-ko-registered.png" width="300" alt="Korean interface on a 390-pixel phone screen, showing the registered claim"><br><sub>Fully bilingual (English / 한국어) and responsive down to 320 px.</sub></p>

All screenshots are from the running app with fictitious data; the registered and frozen states are live devnet transactions. Regenerate them with `HW_CAPTURE_LIVE=1 node scripts/capture.mjs`.

## Run locally

Requires Node.js 24+ and npm. No API keys, accounts, wallet or funds are needed.

```sh
npm ci
npm run build
npm start          # http://127.0.0.1:4318
```

`npm run dev` runs Vite on 5188 with the API on 4318. Both bind to loopback only.

The header toggle switches the entire interface between **English** and **한국어**. The choice persists in the browser and sets the document language. Signed data (identifiers, hashes, the signed work scope) is shown verbatim in both languages.

## The demo in one minute

The desk holds four signed packets for the same work order. Only one should pass.

| Case | What is wrong | Result |
|---|---|---|
| A · Accepted work | Nothing | 8/8 checks pass |
| B · Inflated holdback | Claims ₩1,000,000 more than the buyer accepted (validly signed) | Blocked: amount check |
| C · Buyer consent missing | Buyer did not consent to assignment | Blocked: buyer consent |
| D · Open defect notice | Buyer raised a defect within the warranty window | Blocked: defect check |

1. Verify **B**, **C** or **D**. The desk names the failed check and offers no way to proceed.
2. Verify **A**. The illustrative split appears (below).
3. Record the assignment rehearsal. A receipt is written; download it as JSON.
4. Verify **A** again. It is now blocked: the claim already has a receipt and cannot be assigned twice.
5. Choose **E · Edit a packet yourself**. Change any signed field and verify: the edited field and the signatures fail.
6. Register the receipt on Solana (see below).
7. Check the receipt offline:

```sh
npm run verify -- HW-MRO-XXXXXXXXXXXX.json            # internal consistency, using keys embedded in the receipt
npm run verify -- HW-MRO-XXXXXXXXXXXX.json trust.json # against a separately obtained key registry (GET /api/trust)
```

## The illustrative split

Accepted work: ₩180,000,000. Paid at completion: ₩162,000,000. Holdback: **₩18,000,000** for a 12-month warranty.

| | Amount | Rule (terms `HW-MRO-1.1`) |
|---|---|---|
| Defect reserve kept by supplier | ₩900,000 | 5% of holdback, never assigned |
| Part assignable to a purchaser | ₩17,100,000 | holdback − reserve |
| Purchaser pays today | ₩16,200,000 | 90% of holdback |
| Servicing fee | ₩171,000 | 1% of the assigned part, deducted from the supplier |
| **Supplier receives today** | **₩16,029,000** | price − fee |
| Buyer pays purchaser at warranty end, if no defect | ₩17,100,000 | |
| Flat purchase discount | ₩900,000 | collectible − price |

All arithmetic is integer won. Tests check conservation across 20,000 holdback sizes. The discount is a one-off difference on a claim that can shrink or vanish if a defect is upheld. **It is not an interest rate, a yield or an offer.** The terms contain no annualised rate.

## What is real and what is not

**Real in this build:**

- Ed25519 signatures over canonical JSON, verified against a registered public-key list. Imported packets cannot bring their own keys.
- Fail-closed checks: schema, amount vs accepted work, three signatures, buyer consent, terms hash and an unexpired warranty window, issue time, open defect notice, and prior assignment.
- A SQLite transaction that allows one receipt per claim, with idempotent retries. Eight concurrent requests create exactly one receipt.
- A hash-chained receipt that the bundled CLI verifies offline.
- **A Solana claim registry built only from existing programs** (System, Token-2022, Associated Token Account and Memo), with no custom program to deploy. After a receipt exists, **Register on Solana** sends one atomic transaction (1,196 bytes) that needs three signatures: the demo desk key, and the **buyer and surveyor keys that signed the work packet**, which are the same Ed25519 keys in Solana form. The desk cannot issue a claim token on its own. The transaction:
  - creates an account derived from the buyer's key and `hw-reg:<claimId>`. The buyer must sign as its base, and account creation fails if the account already exists, so Solana itself refuses a second assignment of the same claim from any desk key (the buyer's and surveyor's signers also refuse; see SECURITY.md);
  - creates **this claim's own 2-of-2 Token-2022 multisig** at `hw-auth:<claimId>`, whose members are exactly that buyer and surveyor;
  - creates a Token-2022 mint derived from `hw-mint:<claimId>` with the **NonTransferable** extension, mints exactly **1** claim token to the purchaser and removes the mint authority, which fixes the supply at 1. Freeze authority and the PermanentDelegate (burn) go to that multisig, so the desk keeps no power over the token: an upheld defect needs both to freeze it, and Token-2022 rejects a desk-only or buyer-only attempt;
  - writes `HW3|<claimId>|<receiptHash in base64url>` in a memo that the desk, buyer and surveyor must all sign. The receipt hash commits to the terms hash, packet and plan.

  After confirmation the server re-reads the chain and reports success only if every property holds.
- An optional wallet-signed devnet memo that anchors the receipt hash from your own wallet.

**Not real:**

- No funds, payment, escrow or yield logic runs on-chain. The claim token records who holds the claim. The assignment itself is a rehearsal, not a legal transfer.
- Signatures show who attested. They do not prove that the pump was actually refurbished.
- The supplier, buyer and surveyor keys, the desk key and the purchaser are all generated locally for the demo. **Each party signs in its own signer process** (`server/party-signer.mjs`) with its own key file and its own HTTP address; the desk server holds only the desk key and never sees a party key. Each party checks before it signs. It rebuilds the demo packet itself instead of signing what the desk sends, and signs a new claim id only after its own operator agreed to it. It pins the other parties' public keys. It co-signs a registration only if the desk's transaction is exactly the one it rebuilds itself for that receipt, and a freeze, thaw or burn only for a claim it registered. Any party can run on another machine (`HW_<ROLE>_SIGNER_URL`). In the local demo all three run on one computer, and the signers approve automatically within those rules instead of asking a person. No blockchain can show who holds a key: in a real deal each company holds its own key in its own wallet, and the trust registry records which company owns which public key. See SECURITY.md for what the signers do not check.
- **The registry has run on devnet** (see Live devnet proof below). On-chain assign-once means *once per claim ID per buyer key*, whichever desk key sends the registration: the slot is derived from the buyer's key, so a second desk lands on the same, already-created account. The desk's local database is not what enforces it: a desk that ignores or wipes its database is still refused by the chain. What the chain does not cover: the same claim ID under a *different* buyer key derives a different slot; that is stopped by the trust registry the parties pin and by each party's signer, which registers a claim ID only once, ever. Test and demo ledgers use a separate namespace so they can be reset; the real desk uses none.
- The claim token is **non-transferable by design**. It records who holds the claim and can be frozen; it cannot change hands on-chain. A real resale would need a controlled burn-and-reissue, or a transfer hook enforcing the same checks, which has not been built.
- Registry and co-signer addresses are deterministic and public, so a third party could pre-fund one to block that claim's registration. The desk detects this and reports "occupied by a third party"; nothing is issued.
  - Transaction construction, size, deterministic addresses, the state checker (run against byte-accurate Token-2022 account data), the refusal path and the funding path are all unit-tested.
  - The devnet RPC faucet is closed (HTTP 410). The desk address shown in the receipt panel needs devnet SOL from faucet.solana.com, or a local validator via `HW_SOLANA_RPC=http://127.0.0.1:8899`.
  - Each registration costs about 0.009 devnet SOL (slot, multisig and mint rent plus fees).

## Live devnet proof

`npm test -- --registry` ran the full claim lifecycle on Solana **devnet** on 2026-12-09, with demo desk `2LSDHrGSueNJohcgp2kMER3GRA4ni7eQGCF76kobFfKb` and claim `MRO-HB-2026-635`. The script loads no party key: each party's operator first agreed to the new claim id with that party's own command, then the supplier, buyer and surveyor each signed through their own signer process, exactly as in the app. The signers rebuild every transaction themselves and sign only an exact match. Every refusal below except one was sent straight to the chain with preflight skipped, so the rejection comes from Solana's programs rather than from this app. The exception is the second-desk attempt: the signers refuse it, so it can never be sent, and the Solana runtime rejects it in simulation instead (marked *simulated*):

| Step | Result | Transaction |
|---|---|---|
| Register in one transaction: assign-once slot, **this claim’s own** 2-of-2 multisig (buyer + surveyor), 1 non-transferable claim token, `HW3` memo. Signed by the desk, then by the buyer and the surveyor in their own signers | ✅ confirmed; chain re-read: authority members are the packet’s buyer and surveyor keys; memo decodes to the receipt hash | [msdXftHfiw…](https://explorer.solana.com/tx/msdXftHfiwRLZKxkfDK7GSoVNRXQiEZQKiWkwQixMsRAggE4HVkBCVDDHp2AcEvT2MFocT9p1c2Mc4MPHpiMYom?cluster=devnet) |
| Second registration of the same claim (both parties co-signed it; they do not read chain state) | ✅ **rejected by the System Program**: `already in use` (0x0) | [122c9WHdY6…](https://explorer.solana.com/tx/122c9WHdY6kjaU5Yoemxo9TFvBMXc2DJBTR4PbsApSAeeKcZZ9ugXohwTwyw3peZTwikEGrvj5a5YEkfqj6MndmL?cluster=devnet) |
| **A second desk key** tries to register the same claim | ✅ the buyer's signer **refused** (`other-desk`), so it can never be signed. The Solana runtime, executing the same transaction via `simulateTransaction` with signature checks off (nothing sent), **rejects instruction 0**: the buyer-based slot [`6t4zGbCe…`](https://explorer.solana.com/address/6t4zGbCe2xCXqQVXqzMQxZdy2GnRvkKXzBWmXwwJpEDk?cluster=devnet) is `already in use` (0x0) | simulated; second desk `99cG3VDL…` funded by [P5BJbFzg2f…](https://explorer.solana.com/tx/P5BJbFzg2fGzQCdgLsUWbexCtfxDjuzzxcLaUace8eX6WXB91TNRoRdt5NZB2B1BGoZNtthGEGwsPkAmSvfUCLu?cluster=devnet) and refunded by [4PNEtoappV…](https://explorer.solana.com/tx/4PNEtoappVKqLVvRMuz4z3VECU5Q4mFCup2VQY5PAoJWB5ZdW8y1dcZmX8X6UgE2d79VMj3o9PYFtzPxUg9S5c46?cluster=devnet) |
| Chain state after the second attempt | ✅ still exactly one valid claim token | — |
| **Desk alone** tries to freeze | ✅ **rejected by Token-2022**: `owner does not match` (0x4) | [4uUtVL8wts…](https://explorer.solana.com/tx/4uUtVL8wtssokGaohYv1rBUkSZ1CbszDYwLwNBkcPaE8zW38BnpfhH8DzqmGmftKZSomrcLZub4XzJruN71JYTLn?cluster=devnet) |
| **Buyer alone** (1 of 2; only the buyer's signer was asked) tries to freeze | ✅ **rejected by Token-2022**: `MissingRequiredSignature` | [3LbC36zPqt…](https://explorer.solana.com/tx/3LbC36zPqtHUkW8Y3GBQEhH2Zv5UUZ4yD6RG1pWHS2XCWtzKQdf9cYFfBdXeuWw2hUitajwnfQSQmFz4AZkqtd8A?cluster=devnet) |
| Defect upheld: buyer + surveyor co-sign the freeze | ✅ frozen on-chain; memo signed by both | [2jMf4QnhMm…](https://explorer.solana.com/tx/2jMf4QnhMmtEfPt2Y9JavTtqH2MTXMvv67UT1Lsoxd5mpZkeHQJ8WTkcSqB2m6bD9jEzSK1Xrjo4TUpUXfPbmbv4?cluster=devnet) |
| Co-signed burn (redeem) while frozen | ✅ **rejected by Token-2022**: account frozen (0x11) | [3aSG1oi6ZT…](https://explorer.solana.com/tx/3aSG1oi6ZTtFdt33ihZFTq5HaUSEkHtsa2rbgXph2vRyiNc3WRCQapTesTbXP2jwHUv8SwxuPvyDpJHN4hq95B15?cluster=devnet) |
| Defect rejected: buyer + surveyor co-sign the thaw | ✅ hold lifted | [5bDXpP3U1R…](https://explorer.solana.com/tx/5bDXpP3U1RJ7tW2h1W7ZyTGkUuqQbX6BqxjEgPwR8DUgFfGGVN2G2kujHYyLAtzBV85An8CpaPteHt6CG7Ke2MxF?cluster=devnet) |
| Warranty ended: co-signed burn via the multisig PermanentDelegate (closes the record; no payout) | ✅ supply 0 | [3tNaJ8MwqR…](https://explorer.solana.com/tx/3tNaJ8MwqRwEjzkQgjJgeKWbp7euzwgorzuKqjWTimPVC3q1WbU537Kw1mvKXPBG6Uwnd3CqauAt4eMqn5Rh7PED?cluster=devnet) |
| Second burn | ✅ **rejected by Token-2022**: insufficient funds (0x1) | [3ftdHzNvRe…](https://explorer.solana.com/tx/3ftdHzNvReL9TLJcc8LoUjgch2ug3vpQYNFcYJdsHVvf2REpKxj5CYeuiAZPpd6jCdTPJmybzSDcgL5TjdLTfXsB?cluster=devnet) |

This claim's co-signer authority (Token-2022 multisig, 2-of-2) [`8dPSsyzhrorkN2mZCs3twjd947vDvPEMXx2S74ohG6Nv`](https://explorer.solana.com/address/8dPSsyzhrorkN2mZCs3twjd947vDvPEMXx2S74ohG6Nv?cluster=devnet) · buyer `G7ccPcCp9i2JyLeHsTz3WzX25GsLmgzRSoD6EcdXtaHH` · surveyor `74sSPrgvt3RJunqos74cRkN9F1CHTcPgBeRuevzwewUA` (the Solana form of the same Ed25519 keys that signed the packet; checked against the trust registry) · registry slot [`6t4zGbCe2xCXqQVXqzMQxZdy2GnRvkKXzBWmXwwJpEDk`](https://explorer.solana.com/address/6t4zGbCe2xCXqQVXqzMQxZdy2GnRvkKXzBWmXwwJpEDk?cluster=devnet) · claim token mint [`5A4fTbnqinManCdrcagVAxWrKvjkPHnbyowkNZyUa5SP`](https://explorer.solana.com/address/5A4fTbnqinManCdrcagVAxWrKvjkPHnbyowkNZyUa5SP?cluster=devnet). A registration without the buyer's and surveyor's signatures cannot be produced (unit-tested), and a token controlled by the desk alone is reported as invalid. Earlier runs (2026-12-07 single desk key; 2026-12-08 shared per-desk multisig) remain on devnet and no longer pass the checker. The demo video runs the same lifecycle live from the UI through the same three signers. The full run record is committed at [`submission/evidence/solana-registry-devnet.json`](submission/evidence/solana-registry-devnet.json) (regenerate it with `npm test -- --registry`).

## Validation

```sh
npm test                  # 83 unit/API tests: crypto, checks, arithmetic, replay, concurrency, CLI, copy parity, on-chain registry
npm run build             # strict TypeScript + production bundle
npm test -- --ui          # 12 Chromium tests: flows, custom packet editor, registry offline state, keyboard, KO/EN, 320px, Axe WCAG 2.2 AA
npm test -- --demo        # records a walkthrough video to test-results/evidence/demo/
npm test -- --media       # checks that the recording is fresh, decodable and has distinct frames
npm test -- --rpc         # optional read-only devnet check (network)
npm test -- --registry    # live registry proof on devnet; needs about 0.02 devnet SOL on the desk shown in the UI
npm test -- --privacy     # public-file allowlist and credential scan
node scripts/capture.mjs  # clean-state screenshots of each UI state, desktop/mobile, EN/KO
```

Browser tests start their own server on port 4320 with a fresh, ignored SQLite file.

## Why this problem

Repair suppliers wait on cash that has already been earned, but stays exposed to warranty risk. The holdback is easy to describe and hard to trust from outside: has the buyer really accepted the work, is a defect open, and has the same claim been sold before? Hullwoven puts those questions before any liquidity. It does **not** claim validated demand from Busan yards or buyers, typical holdback percentages, or first-of-kind status. Those still need customer and market research.

See [ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md) and [submission/](submission/). Fonts and dependencies are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Nothing has been deployed, published or submitted.
