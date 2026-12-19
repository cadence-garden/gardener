---
name: plant
description: Gardener initializes a consumer project or runs a read-only health check of its installed packages and bindings, changing only what the user selects.
---

# Project setup, owned by Gardener

Read this project's AGENTS.md and retain its explicit consumer root. Use installed
package contracts; dependencies are read-only. Apply the project directory boundary,
strict documented execution and recording contracts before effects. Plant is passive;
Gardener coordinates the operation and preserves existing human authority.
Once the Gardener is installed in the consumer, resolve `npm run gardener -- helper plant`
and load its resources in order before setup work, including the existing project
`skills/plant/SKILL.md` when present.

**Before install** there is no `npm run gardener` in the consumer. The coordinating
(host or parent) Gardener runs its own CLI against the consumer:
`cadence-gardener plant-state --project <consumer root>`. The
`npm run gardener -- <command>` form applies only after install. If `package.json`
has no `gardener` script, use `npx --no-install cadence-gardener <command>` (the
local bin only; it never downloads from the registry) instead.
The owning role is the Gardener (module `gardener.plant`); this procedure implements
the plant Skill.

Apply [consumer operation checks](../../references/consumer-operations.md) before
installation/setup effects. Explain downloaded-code execution even when lifecycle
scripts are disabled; use the applicable read-only preview and actual host evidence.
Import from an explicitly selected retired workspace follows the separate
[import contract](../../references/workspace-import.md), never inferred cleanup.

## Ticket

Every `/plant` runs on a filled
plant · Communication Ticket.
For a direct `/plant`, Gardener fills it from the conversation; a calling Assistant
or Flow sends its own filled ticket and continuation. Validate before any effect:
caller and receiver, stable request ID and upstream identity, the consumer root,
any user-selected updates or repairs, the exact Gardener and Plant contract
revisions used (for Initialize the Plant contract revision is the declared pin in
`package.json`; record the installed revision after install), permitted effects (install, bootstrap writes, host adapters),
finite limits and retry cap, and the callback route. Return an incomplete ticket
unexecuted with the missing field names; nothing is installed or written. Keep
the acknowledgement separate from the terminal result and return every outcome
to the immediate caller in the originating conversation.

## 0. Add a catalogued extension (operation `extension.add`)

A request to add or install an extension, such as "install Scrum" or "add Agentic
Scrum", is `extension.add`. It is also the route in a Gardener-only garden, where
`conduct` reports `gardenerOnly` and process roles are unavailable until a plant is added:

1. Run `cadence-gardener add <extension>` (for example `agentic-scrum`). It checks
   that the package is reachable and returns a consent receipt (package, version,
   registry). Nothing is written.
2. Compare the receipt with the request. When the owner named this extension, run it
   again with `--yes` and report the receipt. When the owner did not name it, show the
   receipt and ask first: it downloads code.
3. Relay a `no-access`, `unknown` or `check-failed` result as given. Never ask for,
   read or handle a registry token.
4. After an install, run `bootstrap`, then `doctor`, and report the result.

## 1. Choose the mode from observed state

Run `npm run gardener -- plant-state` (read-only), or before install
`cadence-gardener plant-state --project <consumer root>`. It reads the entry file,
`package.json`, `package-lock.json` and installed `node_modules` versions:

- `initialize`: the root Gardener entry is absent or no declared dependency is
  installed. `reconcile` lists partial effects of an interrupted earlier run;
  reconcile them first, never retry blindly.
- `health-check`: the entry exists and every declared dependency is installed at
  the lockfile version.
- `gap`: anything in between or unreadable (an unreadable `AGENTS.md`, a missing
  lockfile next to installed packages, a declared package not installed, installed
  and locked versions differing). Report `gaps` to the caller. No mode is guessed
  and nothing is installed.

## 2. Initialize

1. Apply the consumer-operation check, then install when the user asked to set up this project: that request covers the
   dependencies its `package.json` declares. Without such a request ask first: it
   downloads code. A project without its own `AGENTS.md` needs one
   first; create it only with the user.
2. Install the dependencies declared in `package.json` with
   `npm install --ignore-scripts` within the bootstrap scope. On failure, report
   completed effects and the recovery checkpoint.
3. **Reconcile before any retry.** The next run reads `plant-state` again. When it
   lists `reconcile` effects of a failed or interrupted install:
   - with a lockfile present, run `npm ci --ignore-scripts` against that lockfile and
     read `plant-state` back;
   - without a lockfile, report the partially installed packages and ask before
     reinstalling.
   Never retry blindly.
4. Run `npm run gardener -- bootstrap --check`: Plant identity, pinned version,
   integrity and the actual Terraforming entry of the exact installed version.
   Record the installed Terraforming revision on the ticket. Then the default
   `npm run gardener -- bootstrap`, which adds only the root Gardener entry.
5. Establish the local bindings that Terraforming requires. When the ticket carries
   `preferences` from the garden coordinator, write the read-only garden copy with
   `npm run gardener -- garden-preferences --spec <ticket.json>`
   (`.cadence/owner-preferences.garden.md`, inside this root). Then read back
   `npm run gardener -- plant-state` (now `health-check`), versions and bindings.
6. Introduce Gardener and its responsibilities, and offer to continue optional
   project setup with the user.

## 3. Health check (read-only by default)

Run `npm run gardener -- bootstrap --check`, `npm run gardener -- doctor`,
`npm run gardener -- plant-state --drift` and `npm run gardener -- updates --check`.
The only file the health check may write is the update check's own daily receipt
under `.local/gardener/updates/`; everything else writes nothing. When the ticket
carries the coordinator's `preferences`, also run
`npm run gardener -- garden-preferences --spec <ticket.json> --check`, which reports
the garden copy as `missing`, `current` or `stale` without writing.

Compare the local setup with the Terraforming of the versions actually installed,
including after a manual `npm install` or update. `plant-state --drift` compares the
project's linked skills (`.agents/skills`, `.claude/skills`) and maps with what the
installed Plant itself declares: its skill catalog (installed capabilities and their
`SKILL.md` entries, through the Plant API) and the context maps in its package
manifest. `## Skills` / `## Maps` sections in `TERRAFORMING.md` are an extra source
when present, never required. It reports `stale` references (missing link targets,
an entry pointing at a different installed `SKILL.md`, a skill no longer in the
catalog, a project addition naming a role the Plant no longer has), `missingMaps`
and `newSkills` to link. `missingMaps` holds only maps the Plant requires in the
consumer; when it declares none, the drift note says so. A map shipped inside the
Plant package that is missing is a damaged install: `--drift` returns the integrity
gap naming each file (`owner:path problem`), not drift. New skills are proposed only when the project already
links host skill entries; linking itself stays an explicit opt-in. Report the Terraforming
revision, current versions and bindings, drift, a mismatched pin and available
updates (`unknown` when the registry is unreachable). Offer each repair as a
separate option. Write nothing until the user selects.

## 4. Reconcile selected changes

Carry out only the updates or repairs the user selected. A `missing` or `stale`
garden copy is refreshed from the coordinator's ticket with
`npm run gardener -- garden-preferences --spec <ticket.json>`: the coordinator's
ticket is the selection. A file at that path that the command did not generate is
reported as a conflict and left unchanged. After a package change
run `npm run gardener -- bootstrap --check` and `plant-state --drift` again and re-read Terraforming from the newly installed
version before touching maps, skills or links. Preserve user-authored content.
Optional host adapters, migration and repository operations keep their own
explicit scope.

## 5. Verify and return

Read back versions, bindings and each affected artifact. Report the readback
evidence and the **Terraforming revision**: the installed Plant `name@version` plus
the `TERRAFORMING.md` path that `bootstrap --check` reads (`plant-state --drift`
returns both as `revision`), reported before and after any selected change. Keep package integrity, file evidence,
optional adapters and observed host behavior separate; tests and fixtures do not
prove live Codex or cloud dispatch. On a failed or partial step, return verified
effects, remaining work, the recovery checkpoint and the next owner.

## Standing boundaries

- Missing knowledge indexes, work plans, config, inventories or wrappers are valid.
  Do not generate them to complete setup or an ordinary first chat. Save confirmed
  facts, bindings, requested customizations and actual work records only when needed.
- Default bootstrap never generates skill/agent/rule trees, shared-conduct routes,
  empty settings, inventories or work-plan templates. Baseline conduct, roles and
  task context resolve from installed packages; project additions apply last.
- Native host integration is a separate explicit opt-in. Request only the selected
  host adapters. Adapter files do not establish role activation, native discovery,
  dispatch, external access or observed execution.
- Resolve confirmed bindings through the selected Plant's Terraforming contract.
  Examples do not select roles, profiles, calendars, board layouts or provider
  defaults. Preserve exact canonical labels/field mappings, authorized overrides
  and unrelated data; use admitted executors and readback.
- UI launch, child registration, repository effects, live migration and package
  adoption require their own scope. Availability does not grant those permissions.
