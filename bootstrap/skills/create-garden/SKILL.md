---
name: create-garden
description: Create or adopt a garden workspace from its directory, repository and name, preserving project files and installing Gardener and Plant as development dependencies.
---

# Create a Garden

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

Before this helper's work, run `npm run gardener -- helper create-garden` in the
caller consumer and load the returned resources in order. Existing project
`skills/create-garden/SKILL.md` customization applies after installed behavior;
missing customization is valid and creates nothing.

Gardener owns this setup. Resolve the user's destination directory, exact Git
repository and garden name. Reuse supplied values and inspect the destination;
ask only for missing inputs or a real conflict. Repository creation, commits,
pushes and role activation are separate from linking an existing repository.
Repository creation and pushes are publications sent to Publisher as requests;
local commits stay local.

Apply [consumer operation checks](../../references/consumer-operations.md): explain
downloaded-code execution and the preview/effect boundary, reuse existing authority,
and check actual host prerequisites. During implementation setup use the selected
trusted repository's documented doctor checks. Report credential mechanisms and
configuration locations without reading or copying secret values. A retired
workspace import is a separate explicitly selected operation, not garden creation.

Apply the [project directory boundary](../../references/directory-boundary.md).
When the user asked for a garden and named no destination, choose a new or empty
directory inside the already authorized scope that follows the existing naming. Check it
with `--dry-run`, then create it and report the location with how to undo it. Without an
authorized scope, ask for the location. Do not search siblings or expand filesystem access to choose it.
Read permission alone does not authorize creation or installation.

For a new organization garden, choose its directory the same way. Every garden requires its own coordinator workspace. Install and
configure that workspace, register confirmed parent membership, and verify its
structure and host binding. A project (garden bed) may instead be managed directly
by its garden owner; an installed bed Gardener is optional. The CLI below prepares
one selected consumer workspace; it does not create the full hierarchy or register
children automatically. See the [working guide](../../references/working-guide.md).

Use this consumer's installed Gardener CLI:

```sh
npm run gardener -- create-garden --dest <directory> --repo <repository> --name <garden-name> --dry-run
npm run gardener -- create-garden --dest <directory> --repo <repository> --name <garden-name>
```

The helper preserves existing package fields and adds only Gardener/Plant
devDependencies and missing entry scripts. Existing Cadence versions stay
authoritative; explicit incompatible changes stop for review. Missing versions
inherit exact version pins. A caller's local development dependency supplies only
its installed package's version, never its checkout path. Confirm that version is
published before creating a child garden. Exact `--gardener` and `--plant` specs
may be supplied explicitly; `--plant-package <name>` names the process Plant when
neither the garden nor the caller selects one (the Gardener names none). Local files require explicit development overrides;
existing local bindings stop for review rather than silently propagating.
Existing authentication configuration is preserved without reading it.

A populated remote is cloned only into an empty destination. An existing checkout
must match the selected origin; the helper never replaces another repository or
discards local work. A nonempty unversioned directory cannot silently adopt an
unrelated remote history. Dry run makes no local writes; it may inspect the remote.

The helper installs with lifecycle scripts disabled, checks installed Plant and
performs its mechanical project-layer initialization through Gardener-owned
`/plant`. Read the installed Terraforming entry returned by setup and the operation's
sections; use the [Plant setup skill](../plant/SKILL.md) for project values and roles.
Only pass `--runtimes codex`, `claude` or `codex,claude` from an explicit recorded
runtime choice. No runtime selection means shared entries, without native profiles.

Verify dependency resolution, Plant integrity, repository identity and the default
Gardener contract in the consumer entry before handing the workspace over. The
entry makes Gardener the default conversation without a slash invocation; files
alone do not prove discovery in a fresh host session. Keep unresolved access,
child transport and role settings explicit. Further business work belongs to
the new garden's own Gardener, never the creator's parent consumer.

On failure, report the completed phase and retained files. Reconcile observed
state before retrying; installation or cloning is not atomic with later setup.
Register a parent/child relation only within the confirmed scope and authority;
a registry entry is not a delivered request or a working chat transport.
