# Observation RPC authorization repair

The cross-account write defect reproduced in isolated QA on December 5 is resolved
by `20261206220519_repair_observation_rpc_authorization_fail_closed_v1.sql`.
The specifically authorized production migration was applied on December 6 only
after all isolated security, runtime and regression gates passed.

Both functions now derive their request role from `coalesce(auth.role(), '')`.
Their authorization expression uses an outer `coalesce(..., false)`, requires a
nonnull target, and permits only a matching authenticated owner, the existing
service-role path, or the existing PostgreSQL administrative session path.
Missing/null role, claims or owner identity on the owner path, and foreign
owner targets, fail closed. The service/admin exceptions still require a valid
nonnull target.
Signatures, grants, owners, definer flags, search paths, defaults, payload
validation, idempotent DML and all unrelated behavior are unchanged.

The original guard read an obsolete legacy role setting. Under the tested
PostgREST runtime a foreign request could evaluate `IF NOT(NULL OR false OR
false)` and skip denial. Actual local A→B and B→A attempts originally inserted
rows through both RPCs. The repaired four attempts returned `42501` with zero
changes in all four observation tables.

Verification includes 56 authenticated/anonymous HTTP calls, 30 rollback-only
claim-context SQL cases, owner/service/admin success, null-target denial,
validation and retry/idempotency checks, a 14-check owner API regression and
an 11-check actual browser regression. No unauthorized production write was
tested. Production verification used read-only definition, grant, catalog,
advisor, migration-history and aggregate observation-count inspection.

## Definition drift guards

| Function | Original MD5 | Repaired MD5 |
| --- | --- | --- |
| `submit_daily_layer_wear_memory_v1` | `e8c4d6d9fbab2ba0a292ace2bef68e95` | `ac8078639bc910187ec50a8883dbb77c` |
| `submit_layer_recommendation_feedback_v1` | `357eba3b6847566c3adce3e083aa8620` | `3f8e0249dc360483e7a2dce65f930953` |

The migration checks both exact original definitions and their existing
owner/ACL before either replacement, and verifies both repaired definitions and
metadata afterward. Five isolated drift scenarios passed: exact originals,
replay, body drift in the second function, owner drift and ACL drift. Rejections
preserved both functions; temporary tests were rolled back and removed.

The live migration history contains the exact SQL body committed to Git. The
reusable bootstrap contains 557 original application definitions and exactly
two authorized guard repairs. All four managed Auth function definitions in the
catalog comparison remain unchanged. No scoring, taxonomy, historical record,
permission-grant, Wild-gating or frontend-deployment change is part of this repair.

## Outstanding unrelated defects

- `search_odara_v3`: `42703`, missing `c.fragrance_id`.
- `get_fragrance_profile_v1`: `22023`, cannot extract elements from a scalar.

These remain open. The isolated optional `get-vesper-intelligence` Edge route is
disconnected and returns HTTP 500; fonts/weather/images are intentionally
restricted by QA isolation. Successful core acceptance tests do not classify
these separate limitations as resolved. Existing security-advisor and lint
findings remain recorded as unchanged baselines, not a clean security audit.
