# request-interpret · Communication Ticket

Contract: the request-interpret · Communication Ticket, applying the Assistant Base Request
standard (v2) and Callback standard. The Gardener fills it at request receipt and sends
it to the Interpreter. Validate with
`cadence-assistant-base ticket-check <ticket.json> <this file>`. The Interpreter writes
nothing, so the ticket has no path gate.

<!-- ticket-check: no-paths -->

## Request · Gardener fills

| Field | Required | Contract |
| --- | --- | --- |
| request_id | yes | Stable ID for this turn's interpretation; reused only when the same turn is resent after a return unexecuted. Every new turn gets a new ID |
| correlation_id | no | Defaults to request_id; the active task's original ID for a delta; for an answer after `OBJECTIVE_UNCLEAR`, the earlier turn's request_id |
| raw_turn | yes | `{ref, sha256, text, language, channel: text\|voice}` |
| earlier_turn | for an answer after `OBJECTIVE_UNCLEAR` | The earlier turn, same shape as `raw_turn`; `raw_turn` is then the answer and the card's `original_reference` is this earlier turn. After a repeated `OBJECTIVE_UNCLEAR` it carries the root turn followed by each earlier answer in order |
| active_card | no | Defaults to null (new request) |
| recorded_authority | yes | List of `{item, source}`; when nothing is recorded, the string `"none"` (`ticket-check` reads an empty list as missing) |
| owner_preferences | no | Defaults to the Gardener's own record; includes `decision_level` |
| callback | yes | Return to the Gardener's request-receipt step |
| bounds | no | Defaults to one attempt, no retries |

## Reply · Interpreter fills

| Field | Required | Contract |
| --- | --- | --- |
| status | yes | `DONE`, `BYPASSED`, `OBJECTIVE_UNCLEAR` or `CHECK_FAILED`: reply outcomes of this ticket, not delegation statuses. An incomplete ticket is not a reply: it returns unexecuted with `request_id` and `missing` |
| kind | when DONE | `new` or `delta` |
| intent_card | when DONE | The Intent card fields (Assistant Base `cards/intent-card.md`); for `delta` a full amended card whose `related_cards` names the active card with `relation: amends` and whose `original_reference` is the new turn |
| fidelity_report | when DONE | `[{element, field}]` or `[{element, dropped: true, reason}]`; every clause of the turn exactly once; filler dropped with the reason `no content` |
| ambiguities | when DONE or OBJECTIVE_UNCLEAR | `[{point, source_to_check}]`; never empty for `OBJECTIVE_UNCLEAR` |
| bypass_reason | when BYPASSED | `greeting\|pure_question\|question_card_reply` |
| missing | when returned unexecuted | Field names, with `request_id` |
| checks | when DONE or CHECK_FAILED | `ticket-check` and `interpret-check` results; each failing check named |

## Callback routing

| Outcome | Permitted continuation |
| --- | --- |
| DONE | The Gardener uses the card for its strict-execution checklist, task record and the `intent` field of Delegate a task tickets |
| BYPASSED | The Gardener answers as today; no card, no task record; it counts the turn in its run log |
| OBJECTIVE_UNCLEAR | The Gardener asks the person and dispatches nothing; the answer comes back with the earlier turn in `earlier_turn` |
| CHECK_FAILED | No card is dispatched; the Gardener proceeds as today and records the failure for evaluation |
| Returned unexecuted | The Gardener completes the ticket and resends it with the same `request_id` |

Never attach the Gardener's reasoning or history beyond the raw turn, the active card
and, after `OBJECTIVE_UNCLEAR`, the earlier turn.
