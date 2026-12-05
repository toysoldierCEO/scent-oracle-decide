# Isolated QA authorization finding

Two legitimate accounts in the isolated local Supabase environment reproduced
cross-account writes through `submit_daily_layer_wear_memory_v1` and
`submit_layer_recommendation_feedback_v1`. Both A→B and B→A returned HTTP 200 and
inserted one row for the target account. These were clearly labeled synthetic
records. No production write was attempted.

The local application functions match the production metadata snapshot exactly,
including function bodies and ownership. Managed `auth.uid`, `auth.role` and
`auth.jwt` definitions also match. Actual local JWT diagnostics showed:

| Setting | Observed value |
| --- | --- |
| `current_user` | `authenticated` |
| `session_user` | `authenticator` |
| `auth.uid()` | Acting account's UUID |
| `auth.role()` / JSON claims role | `authenticated` |
| Legacy `request.jwt.claim.role` | NULL |

The two write functions assign the role from the absent legacy setting. For a
foreign target, their `IF NOT (NULL OR false OR false)` condition is NULL, so
PL/pgSQL skips the denial. This is a reproduced failure in the production-snapshot
contract under the tested PostgREST configuration. Production runtime writes
were prohibited and were not tested; production impact is therefore an inference
from matching source and managed Auth helper definitions.

Owner recommendation calls pass. Anonymous signed-in recommendation/write calls
are denied. Forward and reverse foreign Today, dated, legacy and wear-acceptance
RPCs are denied. Direct foreign history reads are denied or empty for all four
observation tables. Those passing checks do not negate the two write failures.

The API regression deliberately returns PARTIAL/nonzero for these failures and
retains their exact deltas. Do not patch the isolated guard merely to obtain a
passing report. A separately authorized backend repair should obtain the role
from `coalesce(auth.role(), '')` and make ownership comparison fail closed with
`coalesce(p_user = v_auth_user, false)`, then repeat both directions and the full
acceptance gate. No such application-function repair or production migration was
applied by this frontend task.

Branch consolidation remains blocked until that gate passes. The unrelated
`search_odara_v3` 42703 and `get_fragrance_profile_v1` 22023 failures also remain
documented; this task does not claim to resolve them.
