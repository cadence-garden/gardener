# Optional selected journal mirror

This is a provider-neutral protocol, not a cloud integration. The executable
orchestrator is `lib/journal-mirror.mjs`; no provider adapter, credential discovery,
automatic setup or uploader is installed. Live cloud behavior remains **unverified**.
Local mock tests establish only the orchestrator's tested behavior.

A mirror write is a publication: only Publisher performs it, through the selected
adapter; the Gardener persists the local journal and sends Publisher the request.
Mirroring is disabled without an explicit binding. The user selects the exact
journal, destination provider/account/container, visibility and remote object
identity, and authorizes maintaining that mirror. Connector access is not
publication authority. Never select the current account, a default folder or a
shared/public destination implicitly. Never pass credentials in this schema,
state, diagnostics or journal content. Authenticate inside the selected adapter
using an established authorized mechanism.

Only invoke after a real local journal update has been persisted and read back.
The caller supplies its actual receipt and before/after SHA-256 hashes, with the
exact explicitly selected journal text. No changed bytes means no mirror work.
Do not export private project context, files, transcripts or neighboring journals
because a connector can reach them. This API receives one selected text value;
it never searches or reads project files. Selection and committed-update evidence
are a trusted caller responsibility, not cryptographic proof of user consent.

## API and strict input

Import `journalContentHash(content)`, `preflightJournalMirror(spec)` and
`mirrorJournalUpdate({...spec, adapter, persistState})`. Preflight is synchronous,
read-only, performs no adapter calls, and never returns journal text. Binding,
journal and previous-state schemas reject unknown keys. IDs/references are bounded
opaque identifiers using letters, digits, `_ . @ / -`, never URLs or credentials.
Hash values are lowercase SHA-256 of exact UTF-8 text (no newline normalization).

The following is neutral schema illustration, not a selected destination:

```js
const spec = {
  binding: {
    enabled: true,
    journalId: 'journal-a', mirrorKey: 'mirror-a', objectId: 'object-a',
    destination: { provider: 'provider-a', account: 'account-a', container: 'container-a' },
    visibility: 'private',
    authority: { confirmed: true, reference: 'decision-a', scope: 'selected-journal-only' },
    mode: 'update', revision: 'r1', contentHash: journalContentHash(before)
  },
  journal: {
    journalId: 'journal-a', changeId: 'change-a', committed: true, receipt: 'receipt-a',
    scope: 'selected-journal-only', selected: true, content: after,
    beforeHash: journalContentHash(before), afterHash: journalContentHash(after)
  },
  previousState: null
};
```

`mode: 'update'` requires the explicitly bound remote revision and its verified
content hash. Prefer an existing stable object and in-place conditional updates
with version history. `mode: 'create'` omits revision/contentHash and requires an
explicitly reserved stable object ID and authority to create that selected mirror.
This API does not reserve IDs or choose destinations. A provider lacking stable
conditional creation cannot use this branch. Once verified, subsequent journal
changes use the same object and prior verified revision regardless of initial mode.
The binding authorizes maintaining this one mirror, not changing sharing settings.

## Adapter obligations

All methods receive only the selected identity: `destination`, `objectId`,
`mirrorKey`, `journalId`, `visibility`. The adapter must enforce that scope with
the real provider and map its selected visibility to an exact verified ACL/audience.
It must not log or return credentials. Errors returned by this library are fixed
reason codes; raw provider exceptions are not exposed.

- `capabilities` must declare `conditionalWrites`, `authoritativeReads`, and
  `versionHistory` as true. Creation also requires `stableCreateIdentity: true`.
  These are adapter assertions; prove them against the provider before adoption.
- `lookup(identity)` returns `{complete: true, objectIds: [...]}` for the exact
  stable mirror key within the selected destination. Exhaust pagination; a partial
  result is not a uniqueness check. Do not rely on a filename alone.
- `read(identity)` returns null only for authoritative absence, or the identity
  fields plus `revision` and exact `content` or verified `contentHash` (SHA-256).
  Size, timestamps and successful transport receipts cannot prove equality.
  If both content and hash are supplied, they must agree. No stale cached reads.
- `update(request)` receives identity, selected `content`, `contentHash`, stable
  `operationId`, `preserveHistory: true` and `ifRevision`. Enforce the revision
  precondition atomically and retain history. Never implement update as delete/create.
- `create(request)` receives those fields with `ifAbsent: true`; create only at
  the supplied object ID, atomically if absent, preserving the stable operation ID.
  A retry must not allocate a new identity. No delete/trash method is ever called.

An adapter that cannot guarantee these properties is unavailable for this protocol;
do not weaken checks to fit it. Provider-supported history and conditional updates
are required here. Provider-specific adapters and live acceptance are separate work.

## Durable state, replay and conflicts

The caller selects a private durable local state location, serializes the entire
operation per binding (including checkpoint/replay), and passes the latest saved
`previousState`. Never discard an unresolved checkpoint to force a fresh attempt.
Use local locking and atomic durable storage appropriate to the actual host;
the module has no filesystem writer, default destination or hidden global state.

`persistState(state, {stateHash})` must durably save and read back the exact state,
then return `{saved: true, stateHash}` only after that verification. `stateHash`
is SHA-256 of JSON with top-level keys sorted (all state values are scalar).
The callback is a trusted durability boundary, not a claim that the library can
verify arbitrary storage. It must not launch a mirror recursively. State contains
only schema version, binding fingerprint, object/change/operation IDs, hashes,
revision preconditions and `pending`/`verified` phases; no journal content, provider
responses, credentials or copied authority text. Retain checkpoint history privately.

Before mutation the orchestrator checks scope, authoritative complete lookup,
object identity, content/hash and revision. Lookup and read must agree: absence
requires zero matches; an existing object requires exactly its bound ID. Either
inconsistency is held before any checkpoint or write. It then requires a saved `pending`
checkpoint. It reads the same object after every write attempt, including exceptions.
An exact desired hash plus matching identity/scope and unique lookup permits a
`verified` checkpoint. An unavailable final checkpoint leaves the pending intent
and reports `remoteVerified: true` separately from durable completion.

On replay, reread the stable object first. Desired content resolves a prior uncertain
write without another mutation. A pending update may retry once per invocation
only if the original revision and hash still match; the conditional provider write
handles concurrent changes after that read. Pending creation with an absent object
is held for reconciliation and is never automatically retried. Changed revisions,
remote drift, incomplete lookups, identity conflicts and multiple matches are held;
preserve every copy and request a scoped reconciliation decision through the owner.
Never choose a duplicate arbitrarily or trash/delete it. A new journal change cannot
supersede unresolved prior intent. Verified sequential changes require a contiguous
before/after journal hash chain.

Results distinguish `disabled`, `no-change`, `ready` (preflight only), `held` and
`verified`. `liveCloud: 'unverified'` is always returned by this generic library.
Held results identify a fixed reason and include pending state where available.
They do not claim the remote write failed: it may have applied. Preserve local
journal success separately from mirror status; a mirror failure must not rewrite
or roll back the journal. No timer, automatic upload, provider installation or
sharing changes are activated by installing this package or calling preflight.
