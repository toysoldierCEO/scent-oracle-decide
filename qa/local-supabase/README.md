# Isolated Vesper QA

This harness runs the real Vesper database contract in a separate local Supabase environment. It imports a sanitized schema and static catalog evidence, then creates synthetic local ownership and observations. It does not replay production migrations or import production accounts, collections, preferences, wear events or feedback.

The verified setup uses Supabase CLI **2.101.0**, Colima **0.10.3** and Docker CLI **29.6.1** on Apple silicon. Colima has a dedicated `vesper-qa` profile with **2 CPUs, 3 GiB RAM and a 30 GiB disk**. Only the harness state directory is shared with the VM. These are local tools; no hosted project or paid infrastructure is created.

## Isolation

The dedicated Docker context is `colima-vesper-qa`. The database, Auth, PostgREST and API gateway attach only to the internal `vesper-qa-internal` bridge. Their network has no external egress. Host access uses SSH forwards bound only to `127.0.0.1:55421` and `127.0.0.1:55422`.

`runtime.mjs` rejects an external network, privileged/host-network containers, production endpoint variables and mounts of credentials or the Docker socket. `verify-isolation.mjs` also checks that outbound TCP to a public address and the production hostname fails. Run that check before creating accounts or recording observations.

The QA frontend uses the explicit local backend and a restrictive CSP. It serves on `http://127.0.0.1:4190`. Its browser connection policy permits the local API only. Catalog images and source URLs are evidence fields; external image requests are blocked. Never use this harness to send a production write.

## Start a fresh environment

Install the free local prerequisites once (Homebrew may request system permission):

```sh
HOMEBREW_NO_AUTO_UPDATE=1 brew install colima docker
```

Use an installed Supabase CLI compatible with the pinned configuration (verified
with 2.101.0). Start the dedicated VM without changing the default Docker context
or sharing your home directory:

```sh
mkdir -p /private/tmp/vesper-isolated-qa
colima start vesper-qa --cpus 2 --memory 3 --disk 30 --vm-type vz \
  --mount /private/tmp/vesper-isolated-qa:w --activate=false --ssh-config=false \
  --network-host-addresses
```

From the repository root:

```sh
node qa/local-supabase/start.mjs
node qa/local-supabase/verify-isolation.mjs
node qa/local-supabase/init-bootstrap.mjs --check
node qa/local-supabase/init-bootstrap.mjs
node qa/local-supabase/create-fixtures.mjs
node qa/local-supabase/serve.mjs
```

For regression runs after initialization, reuse the environment and skip
`init-bootstrap.mjs`. The fixture script reuses completed accounts. Run these
from another terminal while the QA frontend is serving:

```sh
node qa/local-supabase/api-regression.mjs --run
node qa/local-supabase/browser-regression.mjs --run
node qa/local-supabase/cold-bootstrap-regression.mjs
```

The API test refuses occupied test dates. For another run, select a fresh date
with `VESPER_QA_API_DATE=YYYY-MM-DD`; the next date is reserved too. It never
cleans existing observations. The browser run records and clears only the two
registered synthetic accounts' current-day Daily fixtures before starting. It
preserves earlier run evidence and all other dates. Never point either script
at a hosted backend.

After the reviewed observation authorization repair is applied locally, run the
security suite on a fresh synthetic date. It tests actual owner, foreign,
anonymous and service API requests, then runs incomplete-claim and administrative
cases in transactions that roll back. The claim matrix sets `session_user` to
`authenticator` before ordinary cases; it uses `postgres` only for the explicit
administrative case. Missing role/UID, anonymous identity and null targets must
deny, including null targets for service and administrator paths.

```sh
VESPER_QA_SECURITY_DATE=2026-11-15 node qa/local-supabase/security-regression.mjs --run
VESPER_QA_API_DATE=2026-11-17 VESPER_QA_API_EVIDENCE_BASENAME=api-regression-repaired \
  node qa/local-supabase/api-regression.mjs --run
```

The security suite refuses an occupied date and never resets observations. The
API suite compares both function bodies and their unchanged wrappers/defaults
to the reviewed bootstrap manifest. `VESPER_QA_REPAIR_SQL=/absolute/path.sql`
can additionally specify an explicitly reviewed expected repair body when
checking an environment before its bootstrap archive is updated. Neither test
applies a repair. Separate evidence basenames preserve earlier failed runs.

For the Phase 1 private-access regression, install the reviewed Phase 1
migration locally or use the updated bootstrap. The suite checks installed
fingerprints before exercising the RPCs and uses the two existing QA accounts.
Authorized fixture writes use unique synthetic keys. SQL claim cases roll back.

```sh
node qa/local-supabase/private-observation-regression.mjs --run
node qa/local-supabase/browser-regression.mjs --run --fresh-only
```

The private-access suite covers grants and owner-scoped results for the 13
affected views, their nine nested consumers, both loggers and the four
forwarding RPCs. It checks concurrent retries, independent account keys,
owner-scoped decision links, and the December 6 RPC fingerprints. The
fresh-only browser run refuses an occupied local date and checks Collection,
fragrance detail and planner-to-Today navigation before any observation writes.
For an additional run, set `VESPER_QA_BROWSER_DATE` to a verified empty
synthetic date along with `--fresh-only`. This fixes the browser's date only
and preserves the backend's real clock and the earlier run's observations.

For Phase 1B, use the reviewed migration or its reconciled bootstrap, then run:

```sh
node qa/local-supabase/phase1b-security-regression.mjs --run
node qa/local-supabase/cold-bootstrap-regression.mjs
VESPER_QA_BROWSER_DATE=<unused-date> node qa/local-supabase/browser-regression.mjs --run --fresh-only --authorization-only
```

Run these checks serially. The Phase 1B suite verifies the three private
collection view grants, both collection-add overloads, reason-chip callers,
and the installed claim guards. Invalid claim and positive write cases run in
rollback-only transactions; owner and guest API checks use the loopback stack.
Each run saves timestamped evidence, including failed runs.
The authorization-only browser run checks the signed-in read surfaces,
both account switches, and guest access without any observation writes. It
does not replace the full browser acceptance and feedback retry run.

For the feedback retry closeout, run each case on an unused synthetic date
with `--run --fresh-only --feedback-retry-only`. Alternate ordinary reloads
with `--delay-feedback-rehydration`, which holds a real day-memory response
until the harness has inspected the pending receipt. Use
`--check-stale-feedback` to hold the receipt's Web Lock while changing the
date and account, then verify no stale request reached the local API. Run the
full browser flow afterward without `--feedback-retry-only`.

The browser evidence distinguishes the first committed response being lost
from a pre-transport failure. It records pending and acknowledged receipt
states, proves byte-identical request bodies and an unchanged idempotency key,
checks one persisted feedback row, and checks the exclusion after reload.

The cold-bootstrap regression creates a separate temporary local database, copies only local Auth schema definitions, verifies every application function and reference count, and removes the temporary database. The active QA database and accounts remain intact.

The runtime keeps local keys, account passwords and evidence under `VESPER_QA_STATE`, defaulting to `/private/tmp/vesper-isolated-qa`. Keep that directory outside the repository. Do not commit `status.private.json`, `accounts.private.json`, browser storage or credentials.

`init-bootstrap.mjs --check` verifies artifact hashes, checks isolation and reports whether application objects, the QA schema or Auth users already exist. It performs no writes. Initialization refuses an existing environment and has no reset option. An interrupted schema import rolls back as one transaction; it never drops an existing database.

## Bootstrap snapshot

`bootstrap/bootstrap.sql.gz` contains the schema captured through read-only metadata inspection plus 3,936 catalog/reference rows. It includes 190 public tables, 562 application functions, 113 public/private views, constraints, indexes, triggers, RLS and grants. The manifest retains the prior authorization and functional repairs. Phase 3 updates eight function definitions and adds three private helpers; the other 551 definitions match the Phase 2 snapshot. Supabase supplies the local Auth, Storage and system schemas.

The snapshot has 52 catalog fragrances: 42 synthetic inventory candidates, including the twelve named QA anchors, plus catalog support for guest demos and references. The inventory was selected directly from catalog data; no person's collection was read or copied. Existing missing optional evidence remains missing. No sensory scores or qualification thresholds were invented or changed.

The loader connects as the container's local `supabase_admin`, uses `SET ROLE postgres` while creating application objects, then restores the session role before owner-specific default grants. A `pg_catalog` first search path preserves the original built-in UUID default bindings. It imports references before creating custom application triggers. It finally installs `synthetic-environment.sql`, which labels local observations as synthetic and rejects observations for unregistered local accounts. Foreign keys remain enforced throughout.

The archive is deterministic gzip. `manifest.json` records compressed and
uncompressed SHA-256 hashes and checksums for the companion files.
`schema-manifest.json` records the function fingerprints, repaired private
view ACLs and the security migration identities, including the December 6 migration
`20261206220519_repair_observation_rpc_authorization_fail_closed_v1.sql`.
The cold-import check verifies the Phase 1 owner-scoped uniqueness and foreign
key in addition to the repaired grants. `reference-data-manifest.json` records
the reference counts and checked foreign keys. `data-sanitization-log.json`
records operational provenance labels and audit links removed from the static
export. The archive contains no production credentials, user history, or
outbound job configuration.

Inspect the snapshot without running it:

```sh
gzip -dc qa/local-supabase/bootstrap/bootstrap.sql.gz > /private/tmp/vesper-bootstrap-inspection.sql
```

## Synthetic accounts and test results

Fixture account A receives the 42 synthetic inventory candidates. Account B receives a different subset. Local keys and credentials are generated separately from production. These accounts are disposable QA identities; their ownership, wear confirmations and `Too Weak` feedback are test records, not actual sensory observations.

Use both legitimate local sessions to test owner access, cross-account denial, account-switch cache isolation, Solo/Layered acceptance and repeat/retry/reload behavior. Inspect all four local observation tables: `wear_events`, `layer_wear_events`, `daily_layer_wear_memory_v1` and `layer_recommendation_feedback_v1`. A source-level callback test alone does not establish live idempotency.

## Preserved baseline limitations

Before the Phase 2 migration, the baseline probes reproduce search `42703`
and profile `22023` with the existing authenticated fixture accounts. Use
`node qa/local-supabase/phase2-functional-api.mjs --baseline` only on that
pre-repair schema. The current bootstrap contains the two guarded read
repairs. Verify it with `node qa/local-supabase/phase2-functional-api.mjs --verify`.
Its explicit alias, concentration, and malformed-enrichment fixtures are
created and checked inside a transaction that always rolls back.

With the local frontend running, use `VESPER_QA_BROWSER_DATE=2026-10-26 node
qa/local-supabase/browser-regression.mjs --run --fresh-only --planner-probe`
on an unused synthetic date. This exercises a discarded planner read,
actual retry, genuine exhausted response, stale-account protection, and
Cairo Summer detail without observation writes.

External enrichment and SMS providers are not connected to this isolated
runtime. Optional Vesper Intelligence errors from that disconnected route
must be recorded separately from search, profile, and planner assertions.

## Dated layer authority

For the home-reliability frontend closeout, first reverify isolation, then run
`node qa/local-supabase/home-read-regression.mjs --verify`. This uses the two
existing local accounts, checks the reviewed function fingerprints, exercises
dated home/queue/profile/search reads and compares home Balance identity, ratio
and placement with the dated authority. It checks unchanged observation totals
and never submits wear, memory or feedback. Run the Vitest home-coordination and
search-priming tests for pending-request deduplication, retries and stale scope
completion. Hosted latency acceptance remains a separate restricted-preview
workload; loopback results are not hosted performance evidence.

On the verified isolated stack, run:

```sh
node qa/local-supabase/phase3-selector-regression.mjs --verify --inventory
node qa/local-supabase/phase3-wearable-regression.mjs --verify
VESPER_QA_BROWSER_DATE=2026-09-23 node qa/local-supabase/browser-regression.mjs --mode-timings-only --fresh-only
VESPER_QA_BROWSER_DATE=2026-09-27 node qa/local-supabase/browser-regression.mjs --run --fresh-only --cross-device-feedback
```

Use unused synthetic dates; the cross-device scenario records one marked
feedback event and refuses to reset history. The wearable regression adds
real catalog references and synthetic identity fixtures in a rollback-only
transaction. The selector regression has a `--baseline` mode for the
pre-migration snapshot. Report loopback timings separately from hosted
timings; never use this harness as the hosted 1.2-second gate.

Signed-in Balance in the home contract, mode requests, and planner layer
reads use the same dated selector. Planner diversity and explicit cycling
can supply exclusions; those are different inputs, not disagreements.
Valid restored locks are historical decisions, not new recommendations.
Does Not Work excludes the reviewed pairing in both directions on the
server. Too Weak and Too Strong can replace an application in its own
date/context without permanently banning the pair.

Recommendation acceptance checks current effective possession and distinct
identities for new observations. It no longer changes collection ownership.
An already recorded exact wear remains retryable. The existing accept RPC
does not receive a server-issued recommendation receipt or mode; its
boundary is authorized wearable IDs, not proof that the pair was rendered
by a particular server selection. Explicit collection-add and manual
wear logging retain their separate contracts.
