# Daily project update offers

The actual `cadence-gardener conduct` entry runs the daily check. The passive
context loader does not schedule work or install dependencies. A shared durable
record under `.local/gardener/updates/` claims each local calendar day atomically
across all project chats. The host's local IANA timezone is used by default;
`--timezone Europe/Paris` can select the project's timezone explicitly.
Each timezone/day has a separate key. Calendar dates, not elapsed 24-hour periods,
handle midnight and daylight-saving transitions.

Present `update_check.message` when updates are available, including each
current → available version, concise registry-backed changes and the restart
impact. Only the owner's own words create a standing permission for updates, and its
record quotes them. When the project has one, install the offer without asking only when all of
these hold: it meets the permission's conditions, the project's acceptance checks passed
for these exact versions, and the current files and lock are kept as the way back. Then
run `laws apply`, `doctor` and the project's own checks; when one fails, restore the kept files and
report. If any of these is missing, treat the offer as not covered. Without one, ask
once: offer a standing permission together with this update. Do not ask again for a
later offer the permission covers. Entry alone authorizes no installation, service
stop/restart or background schedule. Missing release
notes are stated honestly; descriptions are not invented as version changes.
Disclose that installation persists exact overrides for the full approved
Cadence graph, including transitive packages. These pins constrain future npm
resolution to the versions the user approved.
When the check is unavailable, briefly say availability is unknown and continue
the user's work. Do not claim the project is up to date.

`already-checked-today` returns the prior result without a new check or prompt.
A concurrent or interrupted checker can leave an unavailable result; do not
pretend work is still running. An explicit user request for another check may use
`cadence-gardener updates --check`; ordinary entry must not force a repeat.

Checks use npm's configured registry/authentication, with bounded registry calls;
credentials and `.npmrc` are never read by Gardener. The installed/locked Cadence
graph and stable exact direct pins must agree. Newer candidates are queried
beyond those pins, within the current major (current minor for 0.x). Compatibility
requires Node engine metadata and a consistent Cadence dependency/peer graph.
Missing/unsupported metadata, inaccessible registry, a changed project, or an
ambiguous graph produce an unavailable result, never verified-no-update.

After the user approves the offer, or when a standing permission covers it, execute
`cadence-gardener updates --approve OFFER_ID`. It freshly checks registry
candidates, integrity identities and manifest/lock fingerprints before changing
pins or installing. Changed candidates require a new offer. Installation first
resolves a package-lock-only candidate using exact overrides for every approved
Cadence package, then validates all Cadence versions and integrity identities
before node_modules changes. Frozen npm ci installs that verified lock with
lifecycle scripts disabled. Dependency groups and unrelated override data stay
preserved. Existing ambiguous nested Cadence overrides, workspaces and shrinkwrap
resolution require a separate reviewed plan and are not automatically changed.
Readback must match approved versions and integrity identities. Partial installation remains an
explicit inspect-before-retry result; the command itself rolls nothing back and restarts
no service. Restoring the kept files after a failed check is the Gardener's step.

## Major upgrade notice

The same check also asks the registry for newer stable releases outside that
range (a new major, or a new minor for 0.x). They never join the ordinary offer.
`update_check.major` and a separate "Major upgrade available" part of the message
list each newer release, the Cadence companion versions it pins and any new
packages it needs. When a verified graph over the installed Cadence packages
exists, a major upgrade needs its own approval, or a
standing permission that names major versions; then execute
`cadence-gardener updates --approve-major OFFER_ID`. It runs the same guided path:
fresh revalidation, apply lock, exact overrides, lock-only resolution, integrity
check, frozen npm ci and read-back. A release that needs new packages or has no
verified graph is reported with that reason and needs a separately reviewed plan.

## Migration maps after an upgrade

Any installed package may declare `"cadence": {"migrationMap": "<relative path>"}`
in its package.json. The JSON is
`{"schema":1,"package":"<npm name>","from":"<semver range>","to":"<semver range>","entries":[{"old":"<id>","new":"<id or null>","kind":"flow|skill|role","removed":<bool>,"selection":"<optional>","prerequisites":["<optional>"],"note":"<optional>"}]}`.
After every installed update (ordinary or major) the receipt carries `migration`:
the maps of packages that moved from their `from` into their `to` range, every
retired id still named in AGENTS.md, CLAUDE.md, docs/project-knowledge/**,
.cadence/** and .claude/skills/** (generated files, node_modules and records skipped;
records are declared in the package's `migration-records.json`: .local/**, the work
plan, .cadence/local/**, ADRs, and under .cadence/** evidence, history, journal, run,
receipt, telemetry, log, trace, lock, snapshot and temp files plus preimage, stage,
review and YYYY-MM-DD-dated directories; a garden adds rules, never removes them, in
`.cadence/migration-records.json`, and an invalid garden file stops planning),
exact per-file and per-line replacements, removed ids that need a human decision,
and the prerequisites the maps declare (for example board labels a new flow needs,
created through Publisher).
On demand, `cadence-gardener migrate` builds the same plan (the previous version
comes from the last installed update, or `--from package@version`). It writes
nothing to project files. The approval or standing permission for the update covers its exact replacements:
keep a copy of the files, apply them with `cadence-gardener migrate --apply PLAN_ID`
(optionally `--files a,b`), run `doctor`, restore the copy when it reports a new problem, and report. Decide a removed id from its map and the
project's records; ask only when neither settles it. Apply refuses all writes when any planned file changed
since the plan and reads each written file back. Removed ids are never edited
automatically; report the prerequisites even when nothing needs replacing.

This command implements installation consent only. Preserve any project-specific
release/adoption gate, including a release hold. Never execute approval during a
source implementation task merely to test it against the live consumer.

The two-stage resolver uses npm's documented [lock-only installation](https://docs.npmjs.com/cli/v11/commands/npm-install/#package-lock-only)
and [frozen npm ci behavior](https://docs.npmjs.com/cli/v11/commands/npm-ci/).
