# Move this garden to the public Gardener (bridge)

This bridge moves a garden from an earlier Gardener to the public `@cadence-garden/gardener`. `conduct` reports
`bridge.pending: true` until the garden has moved. When it is pending, tell the owner
once per session, in plain words, that the Gardener can move the garden to the public
`@cadence-garden/gardener`, and ask for approval. The move installs packages, so it never
runs without that approval.

1. Run `npm run gardener -- bridge --preflight` and report its `summary` and any
   `problems`. A problem stops the move before anything changes. Typical fixes: install
   Assistant Base so that custom assistants keep resolving, re-author an assistant whose parent
   is not the Base Assistant or another custom assistant, or update a dependent that
   provides no bridge data (see [Bridge data](#bridge-data-supplied-by-dependents)), or
   record a decision for each role without `authored` metadata (see
   [Roles without authored metadata](#roles-without-authored-metadata)).
2. After approval, run `npm run gardener -- bridge --run`. In order, it:
   - exports the garden's state to `.local/cadence-bridge/<run>/` and writes the handoff
     to `.cadence/bridge/handoff.json`;
   - installs `@cadence-garden/gardener`, the successor each declared dependent names in
     its bridge data, and, when Assistant Base was installed, the Gardener's own Assistant Base
     (the Gardener extension): the version the installed Gardener resolves, else the one its
     package.json declares; never a built-in pin, and the preflight stops if neither is
     available;
   - moves a `cadence.plant` binding that names a dependent to the successor its data
     names;
   - copies the custom assistants into `.cadence/custom/agents/<id>/` and registers them;
   - carries the garden's known write targets (repositories, boards, field ids, deployment
     bindings) into `.cadence/publisher/bindings/` as `carried` Publisher bindings, so
     Publisher does not ask again for targets that already worked; existing bindings are
     never overwritten;
   - records the Gardener's operating mode: a garden without the setting
     `.cadence/custom/gardener/settings.json` gets `{"mode": "accountable"}`, and the
     confirmation carries a note saying so; an existing setting and custom modes are kept;
   - has the new Gardener confirm the handoff (`.cadence/bridge/confirmation.json`);
   - only then archives the old Gardener: the original assistant folders go to
     `.cadence/archive/legacy-gardener/`, links follow them, roles decided `archive` move
     to `.cadence/archive/legacy-gardener/agents/<id>/`, the old Gardener and every
     declared dependent are removed, and the new Gardener's `doctor` must pass. A failed
     run moves archived roles back.
3. Report the result. On `state: failed` the garden was restored. Report `failed.phase`
   and `failed.error`, fix the cause, and run step 2 again. If `rolledBack.ok` is false,
   the backup named in `backup` holds every exported file. Report it and change nothing
   else.

After `state: archived` the public Gardener runs this garden. Start a new session and
follow its entry.

## Roles without authored metadata

A role is `agents/<id>/context-map.json`. One without an `authored` key (a hand-made role
from before Assistant Base role-create), or one whose map does not parse, is neither moved nor
skipped silently. The preflight lists each and stops until the owner records a decision
for every one in `.cadence/bridge/role-decisions.json`:

```json
{"schema": "cadence-bridge-role-decisions-v1", "roles": {"old-helper": "archive", "old-writer": "migrate"}}
```

- `migrate`: the role stays in `agents/<id>/`, marked for re-authoring as an Assistant Base-authored role. The archive phase lists it in the
  [pending-regeneration record](#pending-regeneration-record), and the run result, the
  archive receipt and the preflight summary list it under `followUps` with the record's
  path.
- `archive`: the archive phase moves the role to
  `.cadence/archive/legacy-gardener/agents/<id>/`. It is kept there, never deleted, and
  the receipt lists it under `archivedRoles`.

There is no default. An undecided role, a value other than `migrate` or `archive`, an
unknown key, or a decision for a role that is not here blocks the run before any change.
A decision whose role is already authored (`migrate`) or already in the archive area
(`archive`) is resolved, not a problem.

An `archive` decision also blocks while a rule or instruction file still links the role:
`AGENTS.md`, `CLAUDE.md`, or a project addition in `cadence.projectAdditions` (its text or
its own path). The problem names the file, the line and the role; remove or redirect the
link, then run the preflight again.

`doctor` warns, without failing, for each such role that has no decision, naming both
choices, and for each `migrate` role until it is authored. It is silent once every role is
authored or archived.

### Pending-regeneration record

`.cadence/pending/role-regeneration.json` holds the open re-authoring follow-ups. It sits
outside the bridge's own state and outside every package, so it outlives the bridge and
the change of Gardener. Schema `cadence-role-regeneration-pending-v1`:

```json
{"schema": "cadence-role-regeneration-pending-v1", "updatedAt": "<time>", "roles": [{"id": "old-writer", "path": "agents/old-writer/", "decided": "migrate", "reason": "no authored metadata", "action": "re-author with Assistant Base role-create from its source issue", "recordedAt": "<time>"}]}
```

| Field | Meaning |
| --- | --- |
| `id` | role id, the folder name under `agents/` |
| `path` | the role's folder in the garden |
| `decided` | the owner's decision, `migrate` |
| `reason` | why the role needs re-authoring |
| `action` | what resolves the entry |
| `recordedAt`, `updatedAt` | when the entry and the record were written |

Writer contract: merge, never clobber. Entries for other roles and unknown keys stay, a role
listed again is replaced, and entries whose role is now authored (in `agents/<id>/` or
`.cadence/custom/agents/<id>/`) are dropped. A record that does not match the schema stops
the preflight. A failed run restores the earlier record, or removes it if the run created
it.

Reader contract: any Gardener's `doctor` reads the record and warns for each listed role
until that role is authored. From then on the entry no longer counts, and the next writer
drops it. A listed role counts as a recorded `migrate` decision.

## Bridge data supplied by dependents

The Gardener names none of the packages that build on it. A dependent is any installed
package whose manifest lists the Gardener in `dependencies`, `peerDependencies` or
`optionalDependencies`; the bridge finds them in `node_modules`. Each dependent the
garden declares supplies its own bridge data, in one of two places (if both exist they
must be identical):

- `package.json`: `"cadence": {"bridge": {...}}`
- `payload/bridge.json`

Schema `cadence-bridge-data-v1`; unknown keys are rejected:

| Key | Required | Meaning |
| --- | --- | --- |
| `schema` | yes | `"cadence-bridge-data-v1"` |
| `successor` | yes | npm name installed in its place, or `null` when nothing replaces it (for example, it comes with another successor) |
| `spec` | with a successor | exact version of the successor; required with a successor, never a range or dist-tag |
| `plant` | no | `true` when the dependent is a process Plant and the successor is its public Plant: a `cadence.plant` binding moves to the successor, and the confirmation checks the new Gardener selects it |
| `note` | no | text for the owner |

Example: `{"schema": "cadence-bridge-data-v1", "successor": "@example-public/process-plant", "plant": true}`.

The bridge fails closed and guesses nothing. The preflight stops when a declared
dependent provides no data, its data is invalid, `cadence.plant` names a dependent
without `plant: true`, two dependents claim the Plant with no `cadence.plant`, or a
declared package is not installed (it cannot be classified). A dependent installed only
through another dependent needs no data: it leaves with the one that brought it.
