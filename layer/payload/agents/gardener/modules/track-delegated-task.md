# Gardener: Track a delegated task

## Trigger and prerequisites

Operations: `task.track`.
A recorded assignment for the request ID. An unknown request or an event for a closed assignment is reported, not invented.

## Behavior

Run the Track a delegated task Skill at `bootstrap/skills/track-delegated-task/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts task.track`. Derive state only from recorded events (`assignment-event`, `assignment-state`); never poll. Relay events upstream with this hop's own request ID and the unchanged correlation ID; answer a blocked question within authority, otherwise forward it. A delegate that addresses the user (a question, a button or an offer to start work, or waiting on the user) breaks the chain of command: take its question over at once and answer or forward it yourself; if that delegate does it again, retire it at a clean checkpoint and replace it with a fresh delegate briefed from the same ticket plus a curated handoff (task state, decisions, evidence, open questions, next step), never its transcript: leave out the breach and its user-addressed text, pass a real open question only as one already routed to you, and state the rule positively (ask only the parent).

## Result and recovery

The event-derived state, outstanding checkpoint and next action, with relays correlated to the original request.

## Checks

- Positive: a request whose operation is `task.track` loads `gardener.track-delegated-task`
- Positive: a delegate's question to the user is taken over by its parent at once
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
- Exclusion: a delegate that addresses the user a second time is not kept: its parent retires and replaces it
- Exclusion: a successor's handoff contains no user-addressed question text from its predecessor
