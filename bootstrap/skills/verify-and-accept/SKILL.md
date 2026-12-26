---
name: verify-and-accept
description: Gardener checks a returned result's exact revision against each original criterion and records an acceptance, a rework request or an owner decision asked on a question card.
---

# Verify and accept a result

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

Implements the Verify and accept a result Skill. The owning role is the Gardener
(module `gardener.verify-and-accept`).
Apply the [coordination contract](../../references/coordination.md), in particular
"Handoff and independent acceptance" and "Delegated PR and release gates". It runs
on the Verify and accept a result · Communication Ticket;
an incomplete ticket returns unexecuted with the missing field names.

## Invocation

A calling Gardener supplies the owner's returned result directly, or
[Track a delegated task](../track-delegated-task/SKILL.md) routes the internal
`result-ready` callback here with the request ID, evidence and original criteria.

## Check

1. **Match.** The delivery's request ID must match the recorded assignment and its
   owner must be the accountable owner as tracked (the queue confirmation's
   receiver, or a later owner recorded by an event); a mismatch is returned,
   nothing recorded.
2. **Identify the revision.** The exact commit SHA, PR head or immutable evidence
   URL. The disposition applies to that revision only. When the `result-ready` event
   named a revision, the delivery must name the same one; otherwise `revision-mismatch`
   returns the expected one and nothing is recorded. For a newer delivery, record its
   `result-ready` event first, then check it; for an older one, check the expected revision.
3. **Inspect each original criterion personally** and write the result as `pass`,
   `fail` or `missing` with an evidence link. A pass without an evidence link, and
   a criterion not checked, count as `missing`. A check outside the ticket decides
   nothing and is listed under `unknownCriteria`; a criterion given twice is refused.
4. **CI and reviews complement, never replace.** Green CI or a specialist review
   is recorded beside the criteria; it never turns a criterion into a pass.

Record it with `npm run gardener -- accept-result --spec <verification.json>`:
`{requestId, delivery: {requestId, owner, revision, evidenceRef?}, checks: [{criterion, status, evidence, note?}], ci?, reviews?, questionCard?, sourceIssue?}`.
`ci` is a status string (`"green"`) or `{status, link?}`; a `ci` without a status
returns `returned-unexecuted` with `ci.status`.

## Disposition

The record holds request ID, checked revision, the per-criterion table with
evidence links, decision and next owner.

- **Accepted** when every criterion passes: report upstream with evidence per criterion.
- **Rework** when evidence is missing or work needs correction: the assignment
  stays open in its tracked state and the specific gaps go to the same owner:
  `npm run gardener -- accept-result` returns a separate `rework` relay (`{to: owner, requestId,
  correlationId, revision, gaps}`) for the owner, beside the upstream `callback`. The
  correction needs a new revision, even when only evidence was missing.
- **Hold** (decision `rework` with `progress.state` `hold`) when the correction rounds are
  used up (`round-limit`), or the same gaps came back with the same evidence and notes
  (`repeated-failure`). There is no `rework` relay: send the owner no correction, and
  report the remaining gaps upstream with the `callback` (the top Gardener reports them to
  the user). A newer revision is still checked. With `limitEnforced: false` the ticket
  limits the rounds only in words: compare `progress.used` with them yourself.
- **Owner decision** (`questionCard` given) when a decision exceeds the
  Gardener's recorded authority. A decision inside it is taken and reported
  under the Senior assistant mindset, with no card. The card is a
  question card (the Assistant Base question escalation card)
  with `kind` `decision`: give `question`, `options` (two or more `{option,
  consequence}`, each Impact as its consequence), `recommendation` `{answer,
  reason, reversible}` and `red_reason` for a red item (merge, release, security,
  irreversible, external, money, authority). The acceptance evidence becomes
  `sources_checked` and this step `blocked_step` / `checkpoint_ref`. There is no
  stub, so acceptance stays held, and the owner and callback are kept. The mark
  is red when the decision is red or not reversible, otherwise yellow. Report
  `QUESTION_SENT`. As a delegate Gardener, send the returned `assignmentEvent`
  (`blocked` with `questionCard`) to your caller Gardener. As the top Gardener
  (no caller Gardener), you are asker and holder: ask the person through the
  returned `humanEscalation` (`escalateToHuman`, Publisher readback), never
  through a child's accepted-senders check. An invalid card returns
  `returned-unexecuted` with `request_id` and field names; resend it with the
  same `request_id`. A free-text `escalation` is refused, naming `questionCard`.
- **Answer.** Record it with `npm run gardener -- accept-answer --spec <answer.json>`
  (`{requestId, revision, answer, humanEscalation?, at}`). The first answer
  resumes acceptance once, then rerun `accept-result` for that revision, or for the
  newer one if one was delivered meanwhile. A later
  answer is applied through `how_to_undo`, with no second resume. A `red_reason`
  card is answered only with the person's `human_escalation` receipt. If the
  assignment is cancelled while the card is open, the card closes unanswered
  and acceptance never resumes.

## Revision scope

The same revision redelivered returns `reused` with the saved disposition and
posts nothing new. A different revision submitted as a replacement is checked
again against the original criteria and gets a new disposition. While a question card
of this acceptance is open, it returns `decision-pending` with the card's `request_id`
and held `revision`: record the answer for that held revision with `accept-answer`, then
check the new one. An accepted
assignment is closed: another revision is reported as `assignment-closed` until
the caller reopens it with `npm run gardener -- request-revision --spec <request.json>`
(`{requestId, reason, requestedBy, at}`), which relays the request to the same owner. Earlier
dispositions are never edited; they stay in the record and the source-issue
history.

## Source-issue comment

When the assignment has a source issue, `npm run gardener -- accept-result` returns
the comment body:
it leads with the decision, checked revision or evidence link, unmet criteria and
next action; request IDs and previous checks sit in a collapsed
`Verification history` block. Only when `post` is true, hand it to Publisher as a
`comment.add` write request (the Gardener never posts it itself), read back
Publisher's receipt, then record its link with
`npm run gardener -- accept-comment --request-id <id> --revision <rev> --link <comment URL>` and
include that link in the callback. User notifications follow the events selected
in tracking.

## Return

Return the correlated disposition to the immediate caller: decision, evidence per
criterion, checked revision, next owner and the saved comment link when applicable.
Report partial, blocked or failed results with known effects and recovery
information. Acceptance is not merge, release or adoption authority.
