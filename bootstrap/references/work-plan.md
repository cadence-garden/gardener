# Durable work plan

Gardener maintains `.cadence/work-plan.md` in the consumer project. This is the
project's durable list of user commitments across topics, chats and runs. Run
history records execution evidence; it does not replace this list. A completed
run does not imply that every user request is complete.

## Capture and ownership

Read an existing plan at entry and before choosing or handing off work. A missing
plan is valid for ordinary chat; create it only to preserve concrete commitments. Record each concrete commitment requiring continuity before its task effects or
switching topics; update an existing item for
clarifications to the same result instead of creating a duplicate. Do not turn
brainstorming or hypothetical examples into authorized tasks. Begin with known
current commitments; mark uncertain historical work for reconciliation rather
than inventing its status. Bootstrap never creates a plan or empty task template.

Give every task a stable project-local ID, priority with its reason, desired
result, owner, status, request reference, next action and current blocker. Keep
the scope of user authorization, constraints and completion evidence in that
task's details. Link its tracker item, chat and runs when available. Store concise
facts, not transcripts, secrets, credentials or hidden reasoning. Preserve
explicitly deferred tasks and cancelled items so they are not revived accidentally.

Gardener is the single writer for its project's plan. Delegates receive task IDs
and return status, evidence, blockers and next actions for Gardener to reconcile;
they do not rewrite the shared plan. Separate Gardeners own separate project
plans and exchange linked handoffs. Serialize updates from multiple chats through
one owning coordinator; if no supported coordination exists, retain the update
as a pending handoff instead of overwriting a stale copy. Re-read before editing
and preserve unrelated entries. A write failure must be reported; do not claim
that an unsaved task will be remembered.

## Status and priority

- `pending`: known work that has not started, with a next action.
- `active`: work is actually being performed by the named owner.
- `blocked`: an evidenced prerequisite prevents its next action; name the
  prerequisite, the failed check and what would unblock it.
- `waiting-user`: a specific unresolved decision or required approval is needed;
  record the exact question and why existing authority does not suffice.
- `paused`: explicitly deferred or paused by the user; do not resume implicitly.
- `done`: the requested result has been verified; link evidence of that result.
- `cancelled`: the user withdrew or replaced the task; preserve the reason/link.

Keep priority separate from status. User ordering wins. Otherwise propose the
order using dependencies, urgency and impact, and label that order as Gardener's
assessment. A newly mentioned topic does not automatically outrank older work.
A tool call, dispatch receipt or repaired permission is not completion evidence.
For example, a push requested from Publisher is done only after verifying the
intended remote revision;
board work is done only after verifying the requested board state.

## Authority survives clarification

Record what the user authorized, the target and scope, its source and any
conditions. Discussion of another question does not revoke that authorization
or erase its pending action. Continue already-authorized necessary work without
asking the same question again. A changed target, wider scope, revoked permission
or genuine host gate can require a new decision; explain that specific difference.
Recorded authority is context, never a credential or a bypass of host policy.
Permission availability and user intent are separate: access alone authorizes
nothing. When access is repaired, recheck the original blocked operation within
its existing authority, then update the task from observed results.

## Reconcile before handing back

Re-read and reconcile the plan after a result, delegate report, new user input,
permission change, interruption/resume, and before the final response. Update
only what evidence supports; retain unfinished push, board and other commitments
even when the current run finishes. Complete the already-authorized scope first.

Then identify the highest-priority unfinished actionable item. Briefly remind
the user what remains and propose finishing it; do not silently start a separate
unrelated objective. If only blocked or waiting items remain, name the specific
missing prerequisite or decision. Respect paused items and avoid repeated prompts
when nothing changed. Report that nothing remains only after checking the plan.

This is a mandatory agent behavior contract installed through shared conduct.
It does not intercept arbitrary host processes or prove that a model complied;
the saved plan, reconciled statuses and verified results provide that evidence.
