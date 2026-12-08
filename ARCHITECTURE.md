# Architecture

```mermaid
flowchart LR
  A[Signed work packet<br/>supplier · buyer · surveyor] --> B[Loopback Node API]
  B --> C[Registered keys + fail-closed claim checks]
  C -->|all pass| D[Integer-won split]
  C -->|any fail| E[Reasoned refusal, logged]
  D --> F[SQLite: one receipt per claim]
  F --> G[Hash-chained receipt]
  G --> H[Offline CLI verifier]
  G --> I[Solana registry tx: assign-once slot + 1 non-transferable Token-2022 claim token + memo]
  I --> J[Re-read chain state: slot, supply=1, no mint authority, non-transferable, holder]
```

React + TypeScript render the desk (`src/ClaimApp.tsx`, `src/app.css`, `src/brand.tsx`). Every user-facing string is in `src/copy.ts`, with English and Korean together. The `satisfies` constraint makes a missing translation a build error. Node's built-in HTTP, Ed25519 and SQLite implement the engine. Solana code is loaded only when anchoring is used.

## Claim core — `server/claim-core.mjs`

- **Canonicalisation:** sorted-key JSON; SHA-256 digests.
- **Fixture:** one fictitious work order (`WO-BSN-2026-014`) and four packets. Each party's signer process rebuilds the four payloads itself and signs its own part; the desk server assembles them and never holds a party key.
- **Checks** (all must pass):

| id | Rule |
|---|---|
| schema | exact field set, safe integers, claim/invoice formats |
| work | work order, scope, contract, accepted and holdback amounts match the accepted package |
| supplier / buyer / surveyor | Ed25519 signature valid under the registered key; buyer must also set `buyerAccepted` |
| terms | terms hash matches; warranty ends after completion, is still running, and lasts ≤ 12 months |
| fresh | issued after completion and not future-dated (60 s skew) |
| dispute | no open defect notice |
| replay | no existing receipt for this claim id |

- **Split** (`calculateClaim`), with integer division in BigInt:
  `transferred = holdback × (1 − reserve 5%)`, `price = holdback × 90%`, `fee = transferred × 1%`, `supplierNet = price − fee`, `discount = transferred − price`.
  Invariants: `transferred + reserve = holdback` and `fee + supplierNet = price`. There is deliberately no time-based rate.
- **Receipt:** packet, trust registry, terms, plan, previous receipt hash → SHA-256 → id `HW-MRO-<12 hex>`. `verifyClaimReceipt` recomputes everything and rejects any change to the digest, terms, claim, registry or arithmetic.

## Persistence — `server/claim-store.mjs`

`BEGIN IMMEDIATE` → idempotency-key lookup (same key + same packet returns the original receipt; same key + different packet returns 409) → evaluation → insert with a `UNIQUE(claim_id)` constraint. Refusals are written to `claim_attempts` (the audit trail) and never touch `claim_assignments`. The previous-hash chain helps consistency checks. It is not tamper-proof, because anyone who administers the database can rewrite it.

## API — `server/index.mjs`

| Route | Purpose |
|---|---|
| GET `/api/health` | `{ok, mode:'local-demo'}` |
| GET `/api/claim-desk` | fixture, terms, packets, public keys, session token, receipts, audit |
| GET `/api/claim/audit` | latest 40 attempts |
| GET `/api/trust` | public-key registry, for independent receipt verification |
| POST `/api/claim/verify` | `{packet}` → checks and, if allowed, the split |
| POST `/api/claim/assign` | `{packet, requestKey}` → 201 receipt / 200 idempotent replay / 409 key reuse / 422 refusal |
| GET `/api/chain/status` | cluster, desk and purchaser public keys, co-signer keys, threshold, desk balance |
| POST `/api/claim/register` | `{claimId}` → 201 registration (chain re-read) / 409 already registered, squatted or co-signer refused / 402 unfunded / 502 RPC |
| POST `/api/claim/freeze`, `/thaw`, `/release` | `{claimId}` → 200 new state / 409 state or co-signer refusal (with `reason`) / 502; every refusal is logged in the audit trail |
| POST `/api/test/reset` | only when `HW_TEST_DB` is set (tests) |

Writes require JSON, the per-process session token, an allowed Origin and a loopback Host, and a body of at most 64 KB. Static responses carry a strict CSP. The server binds to 127.0.0.1 and is not designed for public hosting.

## Solana boundary — `src/solana.mjs`

The app builds a Memo-program instruction with the wallet as required signer and the content `HW1|<receiptHash>|<termsHash>`. The wallet signs without broadcasting. The app compares the exact serialized message and verifies the signatures, then submits through the pinned devnet HTTP endpoint and polls with a time limit until it finds a *successful* transaction with the exact memo and signer. Abort before submission means nothing is sent. This anchors evidence; it enforces and settles nothing.

## Frontend states

Load error with retry; idle (previews the eight checks); verifying; blocked (failed check highlighted, stepper marked); passed (split with count-up figures); recording; receipt (download, optional anchor, CLI hint); audit trail. With `prefers-reduced-motion`, animations are switched off and final values show immediately.

## On-chain claim registry — `server/chain-registry.mjs`

The registry needs no custom program. Each claim is registered by one transaction (1,196 bytes on the real desk; at most 1,211 with a test namespace) with **eleven instructions** and **three required signers**: the desk (fee payer and seed base), and the buyer and surveyor keys that signed the packet. Those are the packet's Ed25519 keys in Solana form (`solanaSignerFromEd25519`), checked against the trust registry at server start.

1. `createAccountWithSeed(base=buyer, "hw-reg:<claimId>", owner=System, space=0)`, paid by the desk. The slot address depends on the buyer's key, not the desk's, and the System program rejects creating an account that already exists, so a claim can be registered only once whichever desk sends it.
2. `createAccountWithSeed(desk, "hw-auth:<claimId>", owner=Token-2022, space=355)`: this claim's co-signer authority.
3. `InitializeMultisig2` (m=2; signers = buyer, surveyor).
4. `createAccountWithSeed(desk, "hw-mint:<claimId>", owner=Token-2022, space=206)`.
5. `InitializeNonTransferableMint`.
6. `InitializePermanentDelegate` = the claim's multisig.
7. `InitializeMint2`: decimals 0, mint authority = desk (removed in step 10), freeze authority = the claim's multisig.
8. Idempotently create the purchaser's associated token account.
9. `MintTo 1`.
10. `SetAuthority(MintTokens → none)`.
11. Memo `HW3|claimId|receiptHash (base64url)`, with desk, buyer and surveyor as required signers. Without the buyer's and surveyor's signatures the transaction cannot be produced.

`inspectRegistration` re-reads all three accounts and checks: registry owner; supply exactly 1; decimals 0; no mint authority; freeze authority and PermanentDelegate are this claim's multisig, and that multisig is exactly 2-of-2 of the packet's buyer and surveyor keys (a token the desk controls alone is reported as invalid); the NonTransferable extension is present; the holder balance is 1 and owned by the purchaser; frozen state. `buildFreezeTransaction` freezes the holder account for a defect hold. The RPC comes from `HW_SOLANA_RPC` (default devnet); mainnet is refused. Routes: GET `/api/chain/status`, and POST `/api/claim/register` `{claimId}` → 201, or 409 if already registered, 402 if unfunded, 502 on RPC failure.

## Claim lifecycle on-chain

`registered → frozen (defect upheld) → thawed (defect rejected) → released (burned at warranty end)`

- **Party signers.** The desk server never loads party keys. `server/party-signer.mjs` runs once per party (supplier, buyer, surveyor) as its own process with its own key file and HTTP address (forked on a random loopback port, or remote via `HW_<ROLE>_SIGNER_URL`). At start the desk fetches each party's public key, has every party pin the same trust registry, and assembles the demo packets from each party's signature over payloads it rebuilt itself. For registration and lifecycle transactions the desk signs first, then asks the buyer and the surveyor separately; each returns only its own signature after its checks (see SECURITY.md), and the desk checks the signer key and `verifySignatures()` before sending. A refusal comes back as `cosigner-refused` and nothing is sent. A legacy combined key file is split per party once and then retired.
- **Freeze and thaw** need the buyer and surveyor signatures on the multisig freeze authority; the desk only pays the fee. Each lifecycle transaction carries a memo `HW2|<action>|<claimId>` that lists both co-signers as required signers.
- **Release** burns the single token. The burn uses the co-signer multisig as PermanentDelegate, which is set when the mint is created. After the burn the supply is 0, so a second redeem fails inside Token-2022 itself (`insufficient funds`).
- **A frozen claim cannot be redeemed.** The desk refuses before signing, and Token-2022 would also reject a burn from a frozen account.
- **Routes:** `POST /api/claim/{freeze|thaw|release}`. A transition the current state doesn't allow returns 409.
- **Older tokens:** claims registered before PermanentDelegate was added show as not redeemable rather than invalid.
