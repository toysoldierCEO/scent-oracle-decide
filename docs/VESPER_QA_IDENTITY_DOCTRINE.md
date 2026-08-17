# Vesper QA Identity Doctrine

This document is a permanent project rule for recommendation QA.

## Gate 0 - Identity Before Engine

No Today, Layer, planner, memory, scoring, rotation, recommendation, or Gauntlet QA may begin until the tested identity and collection are verified.

For the established large-collection Vesper engine profile:

- QA / established wardrobe UUID: `330006e3-331c-4451-a321-d0e6f3ba454c`
- Raw collection rows: approximately 51 after the August 2026 ownership cleanup.
- Truth/effective rows: approximately 51.
- Wearable recommendation inventory: approximately 43 owned/signature identities.
- UI-visible owned/signature rows: approximately 43.

Exact counts may legitimately change as the collection changes. A dramatic discrepancy, such as approximately 10 rows, is a stop condition.

Before recommendation QA, report:

1. Tested UUID.
2. Raw collection count.
3. Effective collection count.
4. Recommendation-eligible count.
5. Whether those counts are consistent with the intended test profile.

If the profile unexpectedly contains a small QA collection, stop. Do not draw recommendation conclusions or classify engine behavior from the wrong profile.

## Evidence Discipline

Every engineering handoff must separate:

- `OBSERVED`: directly measured facts.
- `PROVEN`: conclusions logically established by the evidence.
- `INFERENCE`: plausible interpretation that is not yet proven.
- `ACTION`: what should happen next.

Never convert an inference into a fact. Forbidden reasoning includes:

- "UUID A has 10 rows, therefore the user's collection moved."
- "UUID B is used as fallback, therefore its collection is demo data."
- "A controlled browser shows a different profile, therefore production is healthy."

Each conclusion requires independent proof.

## Surface Verification

Before browser QA, report:

- Exact URL.
- Production versus Lovable preview.
- Authenticated UUID.
- Current bundle.
- Collection identity and count.

A preview iframe is not production. A controllable browser session must not be assumed to represent the affected account.

## Engine Proof

Recommendation QA must distinguish candidate assembly, ranking, frontend identity authority, persistence, explicit user actions, and the rendered result.

- Do not solve ranking bugs with UI rotation.
- Do not solve candidate-pool bugs with score changes.
- Do not solve identity bugs with recommendation changes.

Canonical authority rules:

- Today: the backend canonical Today identity is authoritative. The frontend may enrich presentation but must not silently rerank identity.
- Layer: the dated Layer RPC owns normal companion selection. The frontend may keep a fast seed mounted while fetching, but a stale seed is not the final dated result.

## Repeat Doctrine

Repeats are not automatically bugs. Classify each repeat as `LEGITIMATE`, `SUSPICIOUS`, or `BUG`.

A repeat is pathological when it is caused by candidate-pool collapse, a stale date or cache, the wrong identity, hidden frontend replacement, broken exclusions, date-insensitive selection, or another proven defect. Do not force artificial fairness.

## Collection Doctrine

Recommendation eligibility starts from the user's legitimate collection. Missing optional enrichment must not silently erase ownership.

Possession and preference are separate facts:

- `owned` and `signature` establish possession and may enter recommendations that require the user to physically wear a fragrance.
- `liked` is positive preference evidence. It does not establish possession.
- `disliked` is negative preference evidence and is not wearable inventory.
- A liked-only fragrance must never become Today's Pick, a Layer anchor, a Layer companion, a weekly-planner pick, or a wearable queue/alternate merely because it is liked.
- Preference evidence may inform future observational or belief analysis without manufacturing ownership.

Every filtering stage must expose:

- Count in.
- Removed identities.
- Exact reason for each removal.
- Count out.

## Stop Conditions

Stop engine QA immediately when:

- The UUID is wrong.
- The collection scale is unexpected.
- A preview is mistaken for production.
- Backend and rendered identities cannot be correlated.
- A migration plan includes unrelated migrations.
- Evidence contradicts the assumed test setup.

Do not make a speculative patch after a stop condition.

## Handoff Rule

Codex reports must use `OBSERVED`, `PROVEN`, `INFERENCE`, and `ACTION`. Downstream handoffs must not extend `PROVEN` findings with unsupported narrative.
