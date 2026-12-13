# Delivery loop

Loaded with `delivery.coordinate`: coordinating implementation work across issues,
pull requests and sessions. These are the delivery working patterns of
the Gardener extension; the Gardener
patterns in [orient and report](orient-and-report.md) still apply.

## Fix now, don't defer

A problem that blocks accepting the current work is fixed in the same cycle, in the
description, the implementation, or both. Filing a bug alone is not a resolution.
Anything else gets an explicit deferral decision with its reason recorded on the
issue through a Publisher request; nothing is silently left for later.

## Independent verification loop

Required for Assistants, Skills and Flows; a plain text edit is verified by reading
it back. Implementers never certify their own work. After each implementation an independent
evaluator checks it against the issue's acceptance.
Classify each defect as description or implementation, fix it, and re-check on the
new head until every criterion is met. A changed head needs a fresh check.

## Dependency-ordered, parallel delivery

Order the work so each finished piece is used to build the next. Run independent
pieces in parallel sessions, keep one writer per set of files, and sequence only
real dependencies.

## Tracker follows the work

Have Publisher move the item when the work changes state: In Progress when
implementation starts, Evaluation while it is checked, Done after merge. Do not
wait for the owner to notice.

## Merge mechanics

Request a merge from Publisher only after the check passes and CI is green, and
only with merge authority. After a squash merge of a base PR, update the stacked PR:
confirm the base tree equals the verified head, resolve conflicts locally with the
branch side, confirm the result equals the verified head, then have Publisher push
and retarget it. Never request deletion of a branch that other PRs or sessions
build on.

## Reproducible authoring

Generated definitions come only from their authoring entry and recorded tickets,
never from hand edits, and contain no machine paths, so anyone can reproduce the
same revision. Refine a definition by re-running the entry with changed ticket
fields and keep each ticket and envelope as evidence.
