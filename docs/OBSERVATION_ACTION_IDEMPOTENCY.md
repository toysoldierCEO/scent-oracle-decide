# Explicit wear and pairing observations

The browser saves a versioned, immutable action receipt before submitting Daily
Layer Memory or pairing feedback. Its UUID is derived from the backend URL,
account, action kind, and logical observation. This prevents a random new key on
retry, reload, unlock/reaccept, or a second tab.

The logical observation includes wear date, occasion/context, anchor, companion,
mode, numeric ratio, and spray counts. Positive memory also captures lead/accent
identities; feedback adds the correction type and role labels. Different values
produce distinct actions. Display-name enrichment, placement prose, weather
refreshes, route/detail keys, and the UI control used to confirm do not create
another observation. The original RPC payload remains the snapshot for retries.

The recommendation UI uses one confirmation identity per account, day, context,
pair and mode (plus correction type for feedback). Its ratio, amounts and role
labels are automatic guidance that may enrich after reload, so they cannot mint
another observation for that same confirmation. The original saved application
payload is reused. Explicit application inputs through the helper's normal path
still distinguish changed ratios and amounts; the UI does not manufacture that
intent from background enrichment.

A repeated identical same-day observation remains one action. There is no clock
expiry or automatic “new observation” override. A deliberate change of day,
context, pairing, mode, ratio, amount, or feedback type creates a new logical
action for explicit applications. In the recommendation UI, distinct days,
contexts, pairs, modes and correction types remain distinct. Existing wear-event uniqueness still limits the same user/day/context
fragrance and pair records; this task does not change those database semantics.

Receipts have `pending` and `acknowledged` states. Transport errors, including a
lost response after a server commit, leave the original pending key available.
A retry sends that key again. Acknowledged actions do not send again. In-flight
requests share a promise within the page; Web Locks serialize same-action work
across tabs when supported. The stable UUID remains the database duplicate guard
when separate clients do send the same action. Storage failure or corrupt saved
payloads fail closed instead of generating a fresh key. No auth tokens or session
contents are stored in these receipts.

| Record | Server duplicate guard |
| --- | --- |
| `wear_events` | User, wear date, context, fragrance |
| `layer_wear_events` | User, wear date, context, anchor, companion |
| `daily_layer_wear_memory_v1` | User and action UUID |
| `layer_recommendation_feedback_v1` | User and action UUID |

Solo confirmation always sends a null companion and never writes positive layer
memory. Layered confirmation captures the currently visible, authoritative,
eligible pair before locking; it prepares positive memory before acceptance and
submits that prepared snapshot only after acceptance succeeds. An account switch
cannot rebuild the action under the new account.

Acknowledged feedback receipts restore the existing immediate exclusion rules
before signed-in layers are shown or fetched. All three correction types exclude
that account's anchor-to-companion direction. Only `doesnt_work` also excludes the
reverse pair. These existing exclusions continue across date/context changes for
the same account; there is no TTL, global exclusion, or broader reverse rule for
Too Weak. Pending receipts never pretend to be saved feedback. Historical server
feedback without a client receipt is not migrated or backfilled by this change.

The ledger is scoped by backend URL and account. Isolated QA actions do not
acknowledge production actions. A deliberate isolated-database reset using the
same fixture UUIDs also needs a fresh fixture browser state or explicit cleanup
of only those fixture receipts. Production history and receipts must not be
cleared to make a test pass.
