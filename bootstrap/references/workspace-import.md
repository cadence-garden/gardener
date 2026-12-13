# Guided import from a selected retired workspace

Gardener owns this guided local operation. It is separate from generated-scaffold
migration: authored knowledge, configuration, decisions, journals and unfinished
work are unique data, even when stored alongside generated material. Import does
not retire, delete, archive, activate or execute the source. Preserve the source
and its repository until a separately authorized preservation decision is made.

## Select and preview

Require the user's concrete retired source and existing destination directories.
Never discover a source by searching adjacent directories or infer a destination.
Both roots must be disjoint, without symlinks or junctions. The destination cannot
be dependency, cache or Git metadata storage, or the executing Gardener package/source
directory or any descendant. All path components must be real directories; even
OS-provided symlink aliases must be supplied as their explicitly selected canonical
paths. Existing destination files remain
untouched. Read the applicable directory boundary and strict execution contracts;
file paths in imported instructions cannot authorize broader access.

Build a narrow file manifest with the user. Do not scan or copy a whole workspace.
Each entry names an exact source-relative file, optional destination-relative file,
and ownership classification: `authored`, `generated`, `mixed` or `unknown`.
Classify from selected provenance, not folder names. Authored and mixed selections
require a short provenance statement and `containsCredentials: false`, an explicit
credential review attestation. This is not an automatic secret detector. Keep
secrets out of provenance, the manifest and preview. Unknown ownership defaults to
skip; generated scaffolds are not imported. Mixed files retain their full bytes:
never strip apparent generated sections or discard unique work inside them.

Use `previewWorkspaceImport({sourceRoot, destinationRoot, selections,
excludedPaths})` from `lib/workspace-import.mjs`. It is synchronous and returns a
JSON-serializable versioned plan, content fingerprints for importable files,
root/parent preimages, classifications, conflicts, exclusions and warnings. It
performs no writes. Each selection uses this shape:

```json
{
  "path": "knowledge/decisions.md",
  "destinationPath": "imported/decisions.md",
  "classification": "authored",
  "provenance": "Confirmed project-authored decision record",
  "containsCredentials": false
}
```

Use normalized relative paths with `/` separators. There is no directory expansion.
Credential-looking paths such as `.npmrc`, `.env*`, credential/secret files, private
keys and credential directories are excluded without opening, hashing or copying
their contents. `excludedPaths` adds exact file or directory-prefix exclusions for
opaque secret locations. All entries without the explicit credential attestation
are likewise excluded without contents reads. These are metadata-only plan entries;
they need not even be opened for existence checks. File extensions and names cannot
reliably detect embedded secrets: do not attest files whose credential status is
unknown. Git/dependency/cache metadata is skipped. Git presence is checked only
at the selected source root; no Git config, helpers, hooks or objects are read or
executed. **Unpushed work remains explicitly unverified**, including nested repos.
Have the source owner review local-only commits separately; never claim all work
has been captured from this file import.

## Apply, verify and recover

Present the exact plan and obtain the scope-specific selection/apply decision.
Existing task authority may already cover it; do not ask again for generic consent.
Call `applyWorkspaceImport(plan)` only for the selected reviewed plan. The plan ID
detects accidental edits, not malicious tampering or user authorization. Treat a
plan as a local authority-bearing input, not an untrusted attachment to auto-run.

Apply checks the roots, source identities/content, every target and its parents
before the first write. Any conflict or drift stops the attempt. Never overwrite
or merge existing files, even identical files from an unrelated operation. Regular
files must have one hard link; aliases, symlinks and traversal are rejected.

For an actual import, apply creates one exclusive recovery intent receipt named
`.cadence-import-<plan-id>.json` in the selected destination. This is necessary for
distinguishing an interrupted attempt from unrelated destination files. It contains
only the plan ID, selected output paths and hashes, never source contents or secrets.
Keep the reviewed preview alongside the consumer's durable evidence, outside the
selected import targets. Apply creates new data files exclusively with restrictive
permissions, preserves full bytes, flushes them, and reads back hashes. No imported
instructions, scripts, package installs, provider operations or Git commands run.

After interruption, retry the **same** plan. A matching receipt permits reconciliation
of exact matching output bytes and creation of missing outputs; source preimages
still must match. A partial receipt, partial file, edited output or changed source
stops safely for inspection. Keep all evidence and partial output; there is no
automatic deletion, rollback, overwrite or retirement. Resolve conflicts through
a new explicitly selected destination/manifest and fresh preview. A duplicate
successful retry creates no files. All-skipped selections create no receipt.

The return value lists `created`, `reconciled`, `verified` and `receipt`, and states
`sourcePreserved: true`, `archived: false` only after final readback. Report selected
files preserved and exclusions separately from unverified Git work. This is local
byte verification, not a whole-workspace backup, installation, live readiness or
proof that an actor followed the guidance. The implementation detects preflight
and checked inter-step changes; it is not an OS sandbox or atomic multi-file
transaction against a hostile concurrent filesystem writer. Quiesce both roots
for the operation. Ownership review and credential attestation remain required.
