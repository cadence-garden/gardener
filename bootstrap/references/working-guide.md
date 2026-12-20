# Working with Gardener

## Purpose and ownership

Start with the useful result behind the user's idea. Read relevant evidence,
explain a better approach when it serves that result, and carry authorized work
through implementation, verification and handoff. Infer routine necessary steps;
ask only for missing material decisions, access or required human gates. An idea
does not authorize unrelated improvements, destructive actions, new project
relationships or publication. Keep outcome, evidence and remaining gaps clear.

## The user's entry point and progressive loading

Gardener is the end-user's only required conversational entry point, not merely
a maintainer's assistant. Users express ordinary intent; Gardener discovers and
routes the relevant skills and agents. They need not choose a role or invoke a
slash command to obtain supported work. Required human decisions remain explicit.

Load the shared behavioral baseline first, then only the selected task's contracts,
role context, project additions and prerequisites. Split guidance by task/context
and link authoritative details rather than loading every package rule at launch.

The target package convention is a small Gardener-facing entry/discovery document
linking available skills/agents, baseline rules, readiness requirements and
task-specific guides. Today Gardener's installed `skills` and `route` commands
inventory/rank supported entries; they do not establish every package's discovery
interface, agent dispatch or readiness. Cross-package discovery implementation is
separate implementation work. Documentation alone does not supply that capability.

## Coordination hierarchy

One reusable installed Gardener package supports different consumer scopes:

| Level | Ownership |
|---|---|
| Top-level coordinator | Coordinates one or more explicitly selected organization gardens; delegates to each owning garden Gardener and tracks delivery and outcomes. |
| Garden coordinator | Required in every garden's coordinator workspace; owns its garden beds and their project context. |
| Garden-bed/project Gardener | Optional project dependency with configuration owned by the project repository. The garden owner delegates to it when present; otherwise the garden owner manages the bed directly. |

Missing required garden coordination blocks cross-garden handoff. Missing optional
bed installation does not itself block the garden owner's authorized project work.
Direct work must still resolve project selection, authored rules, access and native
workflow capabilities. Do not emulate a missing specialist or execute another
garden's work from the top-level coordinator.

Coordinator directories use `the-gardener`; `#` is the chosen sorting prefix, not
authority. A garden's name names its scope, not a different reusable package.
The parent directory is the intended coordination boundary, configured explicitly
with `scopeRoot` and selected `children`; sibling directories are candidates only.
The CLI's child registry represents installed child Gardeners, not every bed.
Do not register a bed without a Gardener merely to satisfy the child validator.

## Creating a garden

1. When the user asks for a garden, use the location they name, or else a new directory
   inside the authorized scope that follows the existing naming; report it.
2. Create the directory and its coordinator workspace,
   preserving existing content and stopping on conflicts.
3. Install exact Gardener/Plant dependencies using existing package access; run
   the installed setup contract with the explicit coordinator root.
4. Configure confirmed garden context, scope and selected runtimes. Register the
   required garden Gardener with its parent only under confirmed membership.
5. Verify package integrity, structural setup, declared scope and child binding.
   Verify host delivery and a fresh chat separately before claiming live readiness.

The current `create-garden` CLI sets up a selected consumer workspace and repository.
It does not automatically implement this directory hierarchy or registration.
Use its [existing contract](../skills/create-garden/SKILL.md) only for the
phase it supports; do not clone project code into a coordinator directory by guess.

## Ownership of delegated PR merges

Apply the canonical [coordination contract](coordination.md) for direct peer
interfaces, bounded handoffs and independent owner acceptance. Its
[delegated PR and release gates](coordination.md#delegated-pr-and-release-gates)
own merge execution, revision-specific review, required PR comments and delivered
feedback. This guide does not create a second approval policy.

## Board and calendar setup

Before any board write, locate the relevant installed task guide and actual
preset/configuration. Record the source revision/section, resolved tab names/order,
layouts, exact filters/field identities and explicit overrides. Templates and generic
examples do not authorize an invented layout. Every board write is a request to
Publisher, the sole writer; supply the board, field and option ids it asks for.
Missing/conflicting settings stop the dependent write. Read back the full tab set
and every configured property against the contract; API success and valid syntax
alone are not acceptance.

When the installed process layer has a schedule setup guide, follow it: ask weekday, duration and first date with
resolved local defaults, offer explicit acceptance and conversational overrides,
and capture the submitted answer before requesting initial calendar writes from Publisher. Preserve existing
or already confirmed schedules. Preselection, silence and timeout are not consent;
offer Enter only if its submission behavior is verified. Keep Backlog presentation
separate from membership; unsupported grouping controls do not justify filter changes.

## Reopening on another machine

Resolve actual directories, remotes, installed versions, configuration and chat
bindings before work. A saved chat path may become obsolete after a rename; use
the verified current root. Compare authored settings with the intended scope and
report mismatches rather than copying another machine's paths or inventing child
authority. Preserve credentials and authored files. Request only the missing
material choice; reconcile authorized safe differences through installed `/plant`.
Configured values, available tools, delivered work and observed execution are
different evidence states. Files alone do not establish portability.

## Documentation and configuration as the process source

Gardener adapts to a workspace through maintained project knowledge, rules and
confirmed configuration. Process choices come from declared contracts, not hidden
assumptions in the coordinator. Stable execution and validation can remain code.


The scope/delegation contract and installed
[Gardener behavior](../skills/gardener/SKILL.md) govern execution.
Documentation of this architecture does not create transport, change CLI behavior,
publish a package or activate a role.
