# Gardener: Answer or forward a question card

## Trigger and prerequisites

Operations: `question.answer`, `question.escalate`.
A filled `gardener-question-card-v1` card with its chain and callback, and for a mark the deployment's `bindings.attention_mark`. A failed Publisher readback or a missing binding is never reported as asked: ask in the active chat when one is open and record the gap on the card; a red asker stays held, a yellow asker continues on the yellow answer. A binding with no yellow value sets no yellow mark. A mark for an item no open card names is refused with no Publisher call.

## Behavior

Apply the Gardener question card (preset `gardener-question-card-v1`, `question.card.v1`) under the Senior assistant mindset (`base-assistant.senior`). The card names no Skill: check it against its preset (the question escalation card fields, the Gardener card's receipt table and accepted senders), never by a Skill module. Accepted senders: the Gardener extension, process Gardeners, delegate Gardeners and Assistants the Gardener dispatched, and `area` hops for its areas; any other sender returns `invalid_input:sender_not_child` with the right owner named. On receipt: incomplete or empty `sources_checked` returns unexecuted with the Request ID and field names; a `dedup_key` matching an open card links the asker in `linked_askers[]` with no second forward, and a closed card with unchanged basis reuses its answer; inside its area and authority, green: answer (decided by, level, basis, reversible, how to undo) down `chain[]` and report "decided X for <asker>, <level>, basis, can redo by <undo>"; yellow with a reversible recommended option or stub: at the request's decision level `ownership` send the provisional yellow answer first, then forward one hop for the person's view; at level `autonomous` answer yellow and report; at level `strict` forward without answering; another owner's area: one `area` hop; beyond authority or red: set `red_reason` if first, append the addition and forward one hop. A delegate Gardener (its assignment record names a caller Gardener) forwards to that caller's question card through the relay and never sets a mark. The top Gardener asks the person: it has Publisher set the high attention mark (or `process/needs-attention`) when work cannot continue or the question is irreversible or authority-gated, the advisory attention mark only on a reversible recommended option after the yellow answer went down, reads the mark back and asks in the short question form (decision, options with consequences, recommended default), also in the active chat; at decision level `strict` a yellow question is asked as red, at level `autonomous` it is answered yellow with no mark. A person's later answer replaces the yellow one through `how_to_undo` with no second resume. Publisher clears the mark when the card closes and no other open card names the item; with several open cards the mark shows the highest open level. Keep `request_id` and `correlation_id`; each hop adds one `chain[]` entry with its own `hop_id`. An answer from above is adopted or decided on, noted and passed down.

## Result and recovery

Answered (complete `answer`; the asker resumes `blocked_step` once), Forwarded up (new `additions[]` entry and hop), Escalated to human (top Gardener only: `human_escalation` with the Publisher receipt and readback) or Returned unexecuted (`request_id` and the exact fields), per the Gardener question card's callback routing.

## Checks

- Positive: a request whose operation is `question.answer` loads `gardener.question-card` with `base-assistant.senior`
- Exclusion: a card carrying `red_reason` is never answered below the person; a delegate Gardener never sets a mark
