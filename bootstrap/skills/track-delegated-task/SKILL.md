---
name: track-delegated-task
description: Gardener keeps the verified state of a queued assignment from observed events only, relays selected callbacks hop by hop and routes result-ready to acceptance.
---

# Track a delegated task

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

Implements the Track a delegated task Skill. The owning role is the Gardener
(module `gardener.track-delegated-task`).
Apply the [coordination contract](../../references/coordination.md). It starts
from the queue confirmation of [Delegate a task](../delegate-task/SKILL.md) and
runs on the Track a delegated task · Communication Ticket;
an incomplete ticket or event returns unexecuted with the missing field names.

## State record

One record per assignment, kept in the ticket history or the run checkpoint
`.local/gardener/assignments/`, never only in chat: request ID, accountable owner,
last verified event with its evidence link, open question or blocker, an agreed
checkpoint, and the callback chain (return route, parent ticket, user-selected
and internal events). `npm run gardener -- assignment-state --request-id <id>`
returns it with the next action. "What's the status?" is answered from this record: the last verified
event, never a guess. `skippedRecords` in a result names damaged records that were left
out: look up their open cards in the ticket history.

## Events

The vocabulary is fixed: `queued`, `started`, `blocked`, `result-ready`,
`cancelled`. `queued` is the queue confirmation itself. Record each later event
only after it occurred, with `npm run gardener -- assignment-event --spec <event.json>`
(`{requestId, event: {id, event, requestId, evidence, at, owner?, revision?, question?, questionCard?}}`):

- The event applies only with evidence and the matching request ID. A foreign
  request ID is reported as `request-id-mismatch`; the state does not change.
- A `result-ready` event from your own receiver names the exact `revision` delivered
  (commit SHA, PR head or immutable evidence URL). Acceptance checks only the latest one,
  and every later result needs a new event ID and revision. A relayed event carries no
  `revision` (see Relay).
- A repeated event ID is `duplicate-ignored`. A `result-ready` event that repeats an ID or
  revision with other content, or brings back an older revision, is `event-conflict`:
  keep the recorded result. If the receiver has a new one, record it under a new event ID
  and revision. Events before a queue confirmation
  are rejected. A closed assignment (`cancelled`, or an accepted disposition from
  verify-and-accept) reports later events as `assignment-closed` without applying
  them, unless a new revision was requested (`request-revision`).

## No polling

No scheduled checks, status polls or wake-ups. State changes only on incoming
evidence. Only an explicitly agreed checkpoint permits reading existing evidence
for the same assignment at that time and following its agreed action if missed.
Record it on the ticket as `checkpoint: {at, action, agreedBy}` (ISO time, the one
action to take then, who agreed it); any other shape is returned as invalid.
While it is outstanding (no event observed at or after `at`, assignment not
finished), the state's next action names that action. Without a checkpoint the
next action is to wait for the next observed event. Nothing is scheduled.

## Relay

- **User-selected events.** When the event is on the ticket's selected list,
  `npm run gardener -- assignment-event` returns a `relay` for one hop: the caller's route, the
  upstream ticket's request ID, the original correlation ID, the event ID and its
  evidence. The receiving Gardener records it with `npm run gardener -- assignment-event` on its own
  request ID, reusing the relayed event ID and evidence, and relays again, until
  the originating Gardener reports it to the user once. Reusing the event ID lets
  every hop recognise a duplicate. Events the user did
  not select are not notified. `reportedBy` and `reportedRevision` in a relay name the
  lower worker and its part: never record them as `owner` or `revision` of your own
  request ID. Once that request has a revision of its own, a relayed `result-ready` is
  refused (`event.revision` missing): add none, and wait for your own receiver's delivery.
- **Blocked decision.** The Gardener that records `blocked` (with its `question`)
  holds the decision first. It answers within its own authority; only otherwise
  does it send the returned `relay` one hop up. That relay is marked
  `forwardIfBeyondAuthority: true` and `decision` names the holder and how to
  answer. The next Gardener up records it on its own request ID and applies the
  same rule: answer within its authority, otherwise forward it
  one more hop the same way. The answer returns down the same chain: each Gardener
  records it with `npm run gardener -- assignment-answer --spec <answer.json>`
  (`{requestId, question: <blocked event ID>, answer, answeredBy, at}`) on its own
  request ID, which relays it to its receiver, until it reaches the same owner
  that asked. The state returns to its working state, `resumed`.
- **Acceptance.** When the assignment requires acceptance, `result-ready` is an
  internal callback even with no user updates. `npm run gardener -- assignment-event` returns
  `acceptance` with the request ID, evidence and original criteria: route it to
  [Verify and accept a result](../verify-and-accept/SKILL.md).

## Question cards

A `blocked` event may carry a question card (`questionCard`, the
Assistant Base question escalation card, on this Gardener's question card).
It is the asker's non-terminal `QUESTION_SENT`; its own request stays open. A
v1 free-text `question` is wrapped into a card here (`wrappedFromV1` on the
ledger entry); v1 callers still receive the plain `question` and `answer`.

- **Intake runs first, as code.** `assignment-event` returns a question without
  `sources_checked` (`[{source, state, finding, result?}]`, the handoff read among them)
  unexecuted, "read the handoff and
  sources first". It answers a question the handoff holds at once and counts the finding. The
  second finding for the same role in a run cancels the assignment for replacement (`replace`
  in the result): hand a curated handoff to a fresh delegate with `assignment-replace`.
- **Answer from what you hold first.** You own the work, so a delegate's question comes to
  you and never to the person. Before anything goes up, run
  `npm run gardener -- question-resolve --spec <resolve.json>`
  (`{requestId, question: <blocked event ID>, at}`). It answers from the handoff you gave,
  with a pointer ("It's in the handoff: <field>"), and records a `handoff-not-read` finding
  against the delegate: its role, the question and where the answer was. The finding goes on
  the assignment record and, with a run ID, in `.cadence/runs/<run-id>/findings.jsonl`
  (`findings` lists them). If the handoff does not hold the answer, read the files, the
  tracker and the history you can reach. When one of them holds it, run `question-resolve`
  again with `found: {source: file|tracker|history, where, value}`.
- **Only what the person alone holds goes up.** Gather every such question and send them
  in one ask (`assignment-escalate`; in an unattended run, `park`), never one at a time.
- The card is always held and answered back, whatever user events were selected;
  `callback.required: false` needs a reason. A card failing ticket-check is
  `returned-unexecuted` with the field names; the resent card is validated again.
- The sender must be the assignment's receiver, or send an `area` hop
  (`hop: "area"`, `sender`) for an area this Gardener owns (the assignment scope
  or a registered child); otherwise `invalid_input:sender_not_child` names the
  right owner. A changed `request_id` or `correlation_id` is a mismatch; a
  replayed `hop_id` returns the recorded state; an owner already in `chain[]`
  goes to `bindings.unresolved_owner`.
- A matching open `dedup_key` at this holder links the asker (no second relay);
  a closed one with the same `sources_checked` reuses its answer.
- Answer with `cardAnswer` (decided_by, level, basis, authority_source,
  reversible, how_to_undo, answered_at, revision, supersedes) or pass the
  answered `questionCard` from above; each hop adds one `answer_notes` entry.
  The asker and every linked asker resume once; a later revision moves the
  earlier answer to `answer_history[]` with no second resume.
- Another owner's area: `npm run gardener -- assignment-area-hop --spec <hop.json>`
  hands the card to that owner's ledger, never to the caller. Past `answer_by`:
  `npm run gardener -- assignment-stub --spec <stub.json>` resumes once on the stub.
- Top Gardener only: `npm run gardener -- assignment-escalate --spec <escalate.json>`
  returns the Publisher request (`bindings.attention_mark`; `question_cards` names
  this card and the other open cards on the item); record it again with
  the Publisher `receipt` after readback. A `red_reason` card is answered only
  after that. `question-cards --escalated-item <item>` lists open escalated cards;
  `question-card --request-id <id>` reads one card: holder, open or closed, item.
- When an escalated card closes (answered, or `assignment-close` as
  `returned-unexecuted`, `closed-unanswered` or `declined`), `assignment-clear`
  returns the Publisher clear request, or lowers the mark to the highest open
  level while another open card names the item; record it with the `receipt`.
- `bindings.attention_mark` is `{tracker, values}`; a label-only binding sets no
  yellow mark. A missing binding or a failed readback is never reported as asked:
  pass `at` to record it in the card's `attention_gaps`, then ask (red) or tell
  (yellow) the person in the active chat.

## Chain of command

Step 5: hold the chain of command. A delegate sends its questions and start requests
only to its parent, the address its brief carries (`parentAddress`), and never
addresses the user. A delegate that addresses the user (a question, a button or an
offer to start work, or waiting on the user) breaks the chain. Record each breach with
`npm run gardener -- assignment-breach --spec <breach.json>`
(`{requestId, breach: {id, at, evidence, text, neutralQuestion?, delegate?}}`): it goes
into the assignment's state record with its evidence and is counted per delegate.

- **First breach.** Take the question over at once: it is recorded as a `blocked`
  decision on this Gardener's own request ID, in the neutral form you state
  (`neutralQuestion`, required). Answer it within your authority
  (`assignment-answer`) or forward it one hop up, as for any blocked decision; the top
  Gardener alone asks the person. The delegate's question to the user is not left open.
- **Second breach by the same delegate.** The assignment is cancelled at a clean
  checkpoint (`cancelled`, reason `chain-of-command`). Hand the same ticket to a fresh
  delegate: `npm run gardener -- assignment-replace --spec <replace.json>`
  (`{requestId, newRequestId, handoff, link?}`) returns the successor's ticket with a new
  request ID, the same correlation ID, a `parent` link to the cancelled ticket, the
  parent's address and the rule; send it with `delegate-task`.
- **Curated handoff.** The successor receives `handoff`:
  `{state, decisions[], evidence[], openQuestions[{question, routedTo: "parent"}], nextStep}`,
  never a fork or copy of the predecessor's transcript. The breach and its
  user-addressed question or buttons are left out; a real open question it carried
  passes only in neutral form, as an open question already routed to the parent. The
  successor's brief states the rule positively (ask only the parent) and never shows
  the bad example.
- **Check.** `assignment-replace` refuses a handoff that holds any other part,
  user-addressed text, or text from the predecessor's recorded user-addressed messages
  (`returned-unexecuted` naming the problem); `delegate-task` checks the handoff's
  shape again.

## Recovery

In a new chat or context, rebuild the state from the ticket history alone:
`npm run gardener -- assignment-state --history <history.json>` with `{ticket, confirmation, history, dispositions}`
exported from the ticket returns the same state, owner and next action.

## Return

Return the verified state, accountable owner, blocker or next action and any
agreed checkpoint to the immediate caller, preserving the original assignment and
correlated return path. Report partial, blocked or failed results with known
effects and recovery information.
