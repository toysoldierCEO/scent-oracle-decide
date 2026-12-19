# Vesper layer evidence shadow v1

## Scope and guardrails

Operator-only, read-only diagnostics for an explicitly selected account, eligible anchor,
mode, context and wear date. This is not a model calibration, ranking change, runtime
integration, new RPC, application endpoint or migration. The current candidate scorer
and placement resolver remain authoritative. The diagnostic does not approve, insert,
update or delete anything. Every output row has production_approval_override=false.

The explicit project reference is a label, not a connection or authentication check.
Before executing SQL, independently verify the selected Supabase project and account
against the approved target. Do not assume a checked-in client configuration identifies
the database with the observation records. Stop if the target is ambiguous or mismatched.
Use a trusted operator with existing access; never expose this query or private schemas
to application clients. Do not publish results containing personal data.

## Run

Requires Node 18+; no extra dependencies. Example synthetic IDs (replace with verified
values; do not run this example against production):

```sh
node tools/diagnostics/vesper-layer-evidence-shadow.mjs \
  --project-ref abcdefghijklmnopqrst \
  --user-id 00000000-0000-0000-0000-000000000001 \
  --anchor-id 00000000-0000-0000-0000-000000000002 \
  --mode balance --wear-date 2026-12-19 --context daily
```

The CLI prints one SELECT; it does not connect or execute. Review it, then execute using
a trusted read-only operator session in the independently verified project. Optional
arguments: --temperature (finite numeric value in the existing scorer's expected units),
--exclude (repeatable UUID, up to 100), --distinct-from (UUID). Modes: balance, smooth,
bold, wild. Contexts: daily, work, hangout, date. An ineligible anchor returns no rows.

## Interpreting output

Each row records existing-pool membership, dominance and quality flags, bridge/masking
estimates, score and placement allowance where present. The diagnostic labels existing
performance data as missing, partial/catalog unverified, or legacy unverified rather
than manufacturing validated projection or longevity values. A missing value is not a
zero. It does not assert that existing heuristic scores represent measured atmospheric
cohesion.

Shadow states, in precedence order:
1. not_in_existing_candidate_pool — existing eligibility/exclusion is final.
2. no_retest — explicit user instruction recognized in either orientation.
3. review_conflicting_observations — contradictory outcomes for the ordered pair.
4. recall_failed_as_tested — ordered failure; not a universal incompatibility claim.
5. recall_positive_confirmed_application — positive with explicit application confirmation,
   positive numeric spray counts, and nonblank placement fields.
6. recall_positive_incomplete_application — positive but insufficient application evidence.
7. review_missing_performance — unavailable performance inputs.
8. review_unverified_performance — remaining cases; no calibration inferred.

Only versioned persisted observations for the supplied account are included; positive
and failure recall is direction-specific, while explicit no-retest intent is symmetric.
The wear date is used by the existing candidate scorer, not as an observation cutoff.
This reports current evidence and is NOT a point-in-time historical backtest. It does
not infer that a successful observation generalizes across modes, ratios, placements,
contexts or time. The output is an operator review aid, not a recommendation.

## Verification and release gate

```sh
node --check tools/diagnostics/vesper-layer-evidence-shadow.mjs
node --test tools/diagnostics/vesper-layer-evidence-shadow.test.mjs
```

Eight standalone tests cover validation, injection rejection, exclusions, SELECT-only
structure, bounded account scope, provenance, precedence and CLI behavior. A live
read-only pilot in the verified observation database evaluated five anchors across
four modes (980 rows), with zero approval overrides. Explicitly excluding a previously
positive pair preserved the existing candidate exclusion. These are diagnostic
regressions, not a statistical estimate of prediction accuracy. No personal trial
records are included in this repository.

Full application tests/build, deployment target reconciliation and integration QA
remain separate gates before any runtime integration or production change. Do not
merge or deploy on the basis of pilot results alone.

## Live contract guard (v1)

For the real scent database use the guarded entry point rather than the generic
generator. It accepts the same named inputs, but requires the explicitly reviewed
production project reference and pins the exact candidate scorer and placement resolver
definition fingerprints. The returned single-row envelope contains contract status,
the observed definition hashes, privacy boundary flags and an array of shadow rows
only on a verified contract. Any fingerprint or privilege drift blocks the output;
do not automatically replace the reviewed hashes to force a pass. In a database
without the requisite schema, the query may fail to parse; that is also a hard stop.

The target label still cannot authenticate the server; independently select the
verified connector destination. A mismatch between the Lovable-generated demo project
and dedicated production client is intentional: the app uses odaraSupabase from
src/lib/odara-client.ts and the production URL in src/lib/odara-auth-constants.ts.
The Lovable generated .env and demo Supabase configuration must **not** be changed
blindly. Current active integration preview and GitHub main are separate revisions.

```sh
node --test tools/diagnostics/vesper-layer-evidence-shadow.test.mjs \
  tools/diagnostics/vesper-layer-evidence-live-guard.test.mjs
```

The guarded CLI is still an operator-only query generator, not a new RPC or live
request hook. Persisted observations remain inaccessible to application clients;
the verified live private schema has no anon/authenticated USAGE, and user_wear_trials
has RLS enabled and no anon/authenticated SELECT. Do not expand those grants.
No production data, scoring, frontend, migration or deployment changes are needed
for the guarded diagnostic.
