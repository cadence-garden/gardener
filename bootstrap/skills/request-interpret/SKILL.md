---
name: request-interpret
description: Interpreter turns one raw human turn to the Gardener into an Intent card, or a delta of the active card, with a fidelity report; it restates, never decides or adds authority.
---

# request-interpret

Implements the request-interpret Skill.
Executor: the Interpreter (module `interpreter.request-interpret`),
sub-assistant of the Gardener,
which fills the [ticket](ticket.md) itself at `request.receive` and runs this Skill inline
(option A) or as a fresh-context child (option B). No Flow calls it. Commands run as
`npx --no-install <bin> ...` with the locally installed `cadence-gardener` and
`cadence-assistant-base`; nothing is downloaded.

## Steps

0. **Ticket.** `cadence-assistant-base ticket-check <ticket.json> <this Skill's ticket.md>`.
   A missing field returns the ticket unexecuted with `request_id` and `missing`; no card,
   no other check runs.
1. **Bypass.** A greeting, a pure question (no work requested) or a reply to an open
   question card returns `BYPASSED` with `bypass_reason`. A turn with any work-requesting
   clause is interpreted whole; its greeting is dropped with the reason `no content`. In
   doubt, interpret. Paused voice speech never arrives here (the Gardener holds it).
2. **New or delta.** No active card, or unrelated work: a new card. Feedback, a correction
   or a priority change on the active card: a delta, a full card whose `related_cards`
   holds `{ref: <active request_id>, relation: "amends"}` and whose `original_reference`
   is the new turn; copy every field the new turn does not change. A correction with no
   active card, or naming a closed card, is a new card with the Ambiguities row "which
   card is corrected".
3. **Split** the turn into elements (sentences, list items, clauses): goal, outcome,
   limit, permission, complaint, priority, open point.
4. **Fill** the card (fields below). Constraints are quoted verbatim in the original
   language. Scope and non-goals are never wider than the turn. Complaints become
   observations under `feedback`.
5. **Fidelity report.** Every element once: `{element, field}` or
   `{element, dropped: true, reason}`; `element` is copied exactly from the turn.
6. **Check and return.** Run `cadence-assistant-base ticket-check <card.json>
   "$(cadence-assistant-base path cards/intent-card.md)"` and `cadence-gardener
   interpret-check <card.json> <turn.txt> <authority.json> <preferences.json>
   [<active-card.json>] [--answer <answer.txt>]`. `DONE` only when both exit 0;
   otherwise `CHECK_FAILED` with the failing checks and no card. If the Objective cannot
   be stated, `OBJECTIVE_UNCLEAR` with the ambiguities and no card. The person's answer
   comes back with the earlier turn: `turn.txt` is the earlier turn (it is what
   `original_reference` hashes), each answer is an `--answer` (in order), every clause
   of all of them is mapped once and the answer fills the Objective.
   `authority.json` is the ticket's `recorded_authority` (a list, or `"none"`);
   `preferences.json` its `owner_preferences`.

## Card fields (JSON)

Required: `request_id`, `from`, `to`, `objective` (never `unknown`), `expected_outcome`,
`authority_envelope`, `original_reference`. `unknown` is valid elsewhere; a required
`unknown` needs an Ambiguities row naming the field.

| Field | Shape |
| --- | --- |
| `original_reference` | `{ref, sha256}`: pointer to the retained turn and the SHA-256 of its exact UTF-8 bytes |
| `authority_envelope` | `{allowed: [{item, source: {quote} or {recorded}}], not_granted: [], decision_level: {recorded, override, quote}}` |
| `constraints_verbatim` | strings copied byte-for-byte from the turn |
| `scope` | `{item, trace}`, `trace` being a fidelity `element` (or a verbatim string) |
| `ambiguities` | `{point, source_to_check, field?}` |
| `related_cards` | `{ref, relation}` |

## Rules

- **Never raises authority.** An allowed item cites a recorded `{item, source}` pair or a
  quote of this turn that names that action. A general go-ahead ("just do it") grants
  nothing new: list the action under `not_granted` and add the Ambiguities row
  "authority for X". The decision level is the recorded preference; an override for this
  request only quotes the person ("ask me before each step" gives `strict`); the
  recorded preference is never changed.
- **Ambiguities are listed, not resolved**, each with the source to check first.
- **No invention, no side effects.** No search, no question to anyone, no action on the
  request; the reply goes only to the Gardener.
- **Delta.** Its envelope gains only items quoted from the new turn; a constraint is
  removed only by the person's words in the new turn.

`interpret-check` exits 0 with `{"ok":true}`, 1 with the failures
(`constraint-verbatim`, `fidelity-unmapped`, `scope-untraced`,
`unknown-without-ambiguity`, `authority-source`, `level-raised`, `reference-hash`,
`delta-field-changed`), or 2 with `usage` when a file is missing or a delta has no
active card; exit 2 is never a pass.

## Compute

Work class `drafting`, `standard` model, `medium` effort, one attempt, no automatic
upgrade; a missing input or a failed check returns to the Gardener.
