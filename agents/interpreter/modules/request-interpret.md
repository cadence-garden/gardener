# Interpreter: Interpret a raw request

## Trigger and prerequisites

Operations: `request.interpret`.
A complete ticket: `ticket-check` against the Skill's `ticket.md`. A missing field returns the ticket unexecuted with the Request ID and the field names; no card is made and no check runs.

## Behavior

Run the request-interpret Skill at `bootstrap/skills/request-interpret/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts request.interpret`, on one ticket (`bootstrap/skills/request-interpret/ticket.md`) from the Gardener. Bypass greetings, pure questions and replies to an open question card with the reason. Otherwise build a new Intent card, or a delta when the turn is feedback, a correction or a priority change on the active card: a full card whose `related_cards` names the active card as amended, whose `original_reference` is the new turn, with unchanged fields copied. Map every element of the turn in the fidelity report; quote constraints verbatim; source each allowed item from the recorded authority or a quote that names that action; list ambiguities with the source to check first. Run `ticket-check` on the card against Assistant Base `cards/intent-card.md` and `cadence-gardener interpret-check`.

## Result and recovery

`DONE` with the card or delta and the fidelity report only when both checks pass; `CHECK_FAILED` with the failing checks and no card; `OBJECTIVE_UNCLEAR` with the ambiguities and no card; or `BYPASSED` with the reason. Each correlates to the Request ID and returns only to the Gardener's request-receipt step.

## Checks

- Positive: a request whose operation is `request.interpret` loads `interpreter.request-interpret`
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
