# Strict documented execution

Strict documented execution is the execution contract for every delegate,
specialist, worker chat and bounded role the Gardener coordinates, and for any
documented operation run under this contract. It is not a Gardener operating mode:
the Gardener itself works in its active operating mode, `accountable` by default
(see the [operating-modes Skill](../skills/operating-modes/SKILL.md)). The objective is repeatable results from the
same documented requirements, not agent-selected improvements. There is no
implicit discretionary mode. Explicit user instructions and higher-priority
platform requirements retain priority; this contract never grants access or
bypasses a host restriction.

Apply the [project directory boundary](directory-boundary.md) before locating or
reading any source. A missing contract never authorizes searching another project.

## Read and establish the expected result

Before effects, read the applicable installed entry, workflow, role, required
references and confirmed project configuration. Follow references that define
the operation's prerequisites, defaults, output and verification. Discovery
metadata, a search excerpt, a familiar name or a previous version is not a
substitute for reading that contract. Keep the installed version/source explicit.

For the requested operation, record a concise execution checklist in the current
work-plan task or a linked project-owned document. Include:

- The user's requested result and existing scope of authority.
- Source path/version and section for each required action or output setting.
- The exact documented default, plus any explicitly authorized project override
  and its request/decision reference.
- Prerequisites, ordered steps, responsible roles and observable acceptance
  checks. Include required recording and dispatch boundaries.

This is a requirements-to-result record, not private reasoning or a transcript.
Reuse an existing valid checklist on continuation. Complete the authorized work
without asking the user to approve documented defaults or repeat an approval.

## Execute the documented default

Apply the prescribed defaults exactly, including names, fields, values, filters,
grouping, sorting, relationships and output destinations when specified. Do not
add, omit, rename, substitute or simplify an output or workflow step because it
looks useful, conventional, faster or easier. Do not turn an example, candidate,
optional catalog entry or provider default into a selected project requirement.
Availability of a tool, permission or template does not authorize its use.

For example, a profile listing possible views does not authorize creating those
views. An example excluding a work-item type does not authorize that filter.
If the selected contract requires one board grouped by iteration, implement
and verify that result; do not add extra boards or type-specific views.
This example constrains interpretation; it does not install a universal board
layout or replace the selected Plant's versioned product contract.

Execute documented technical choices and workflow branches using their stated
conditions. Routine implementation details within an explicitly requested code
change may be resolved without another approval when they preserve the specified
behavior and authority. This does not permit choosing missing product defaults,
skipping gates, replacing roles or changing external configuration.

## Fail on gaps instead of inventing a result

Close an ordinary gap yourself when the step can be undone, and say how. If a
required value, default, instruction, source or capability is still missing,
unreadable, contradictory or unsupported, stop the dependent action before its
effects. State the exact missing requirement, sources checked, affected action
and what would unblock it. Preserve already verified progress and unrelated
work; continue independent authorized actions whose requirements are complete.
An unread source must be read before declaring its instructions missing.

Do not choose among conflicting documents by preference. Resolve precedence from
the documented project resolution rules and explicit user decisions. If that
does not resolve the conflict, report it. Do not quietly replace an unavailable
specialist with a generic agent or skip an unsupported setting. A successful
subset is partial, not compliant completion.

When no complete default exists, record a contract gap. Do not ask the user to
redesign every setting that already has a documented default. A proposed repair
to the instructions is separate from permission to apply that repair to a live
project. Never rewrite the governing instructions retroactively to justify an
unrequested action.

## Overrides are explicit and bounded

Deliver and verify the documented default first. Subsequent customization needs
an explicit user request; an already explicit request to customize defines that
task's exception without forcing a redundant default deployment. Record the
affected settings, scope and request reference as a project-owned override.
Preserve existing confirmed overrides during reconciliation. A vague request to
"set up the project" or "make it work" is not permission to redesign it.

An exception applies only to its stated scope. It does not relax this policy for
other tasks, agents or future projects. Broader autonomy requires an explicit
rule change and bounded evaluation; Gardener must not enable it for itself.

## Recording, delegation and acceptance

When the Runs extension is installed, apply its run history, chat binding and
token accounting contracts; the parent uses its bounded telemetry interface and
passes detailed accounting to the Runs extension's own interface. Without it, keep the same
evidence in the work plan and report; never claim a recorded run.
Only Flow and Skill runs are recorded (start event, Runs view, token watcher);
a custom task with no Flow or Skill behind it is not recorded as a run.
Setup/configuration effects run through a Skill, including
external board creation requested from Publisher, are work: record their run and step starts before
effects, then results or blockers. Initial installation may first establish the
recorder; that prerequisite is not an exemption for later configuration. If the
recorder cannot be established, report the gap and follow the documented explicit
exception process. A provider receipt alone is not a run trace. Link receipts
to the owning run/step using supported reference fields; do not invent schema keys.

Pass the checklist, exact contract sources, confirmed overrides, scope, child-run
identity and this rule to every delegate. Require its observed results, receipts
and unresolved differences. Delegation cannot weaken the parent's constraints.

Before claiming completion, compare the actual read-back state with every
acceptance check, including absence of unrequested additions within the operation's
owned scope. Preserve unrelated pre-existing resources; this check does not
authorize deleting them. Record pass/fail/unknown and evidence. Applied writes,
successful commands and plausible appearance do not by themselves prove compliance.
Keep the task open for unresolved required checks and reconcile the work plan.

Preserve append-only execution history and provider receipts, including mistakes.
Record authorized corrections as new linked actions; do not erase old receipts
or fabricate historical execution events to make a run appear compliant.

This package supplies mandatory installed instructions through the resolved context.
It does not intercept arbitrary host tool calls. Test and review evidence for
this contract must be distinguished from observed compliance by a live agent.
