# Gardener: Delegate a task to the accountable owner

## Trigger and prerequisites

Operations: `task.delegate`.
A complete ticket. Missing fields return `returned-unexecuted` with the field names. No owner, several owners, no transport or no readback is a gap: the Gardener keeps the assignment, dispatches nothing and tells the caller what is blocked and what it can still complete within scope.

## Behavior

Run the Delegate a task Skill at `bootstrap/skills/delegate-task/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts task.delegate`. Brief from the user's principle and its full scope, never only the literal example. Fill the communication ticket (project, desired result, criteria, scope, authority, caller, correlation ID, return route) and choose the recipient from declared ownership: document owner, project registry, then child Gardener scope. Every brief carries your address as the delegate's parent and the chain-of-command rule: the delegate sends its questions and start requests only to you and never addresses the user (no questions, no buttons or offers to start work, no waiting on the user). Count the handoff only after `delegate-confirm` records the receiver's queue confirmation.

## Result and recovery

The recorded handoff (pending-confirmation, then queued with the receiver's confirmation) or the blocked gap with retained responsibility.

## Checks

- Positive: a request whose operation is `task.delegate` loads `gardener.delegate-task`
- Positive: a brief that `task.delegate` sends carries the parent's address and the chain-of-command rule
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
- Exclusion: a brief without the parent's address or the chain-of-command rule is not dispatched
