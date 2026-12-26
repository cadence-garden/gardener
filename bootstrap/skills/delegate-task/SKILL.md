---
name: delegate-task
description: Gardener hands an authorized request to the one accountable Gardener and counts the handoff only after that Gardener confirms queue placement.
---

# Delegate a task

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

Implements the Delegate a task Skill. The owning role is the Gardener
(module `gardener.delegate-task`).
Apply the [coordination contract](../../references/coordination.md) first. The
sender keeps responsibility until it holds the receiver's queue confirmation.

The recipient must be installed: a role that `npm run gardener -- role <id>` resolves, a
registered child Gardener or a named owner. When `conduct` reports the needed context as
`unavailable`, do not delegate: report that the capability is not installed, with its reason.

## Ticket

Fill the Delegate a task · Communication Ticket
as a consumer-relative JSON file and run
`npm run gardener -- delegate-task --spec <ticket.json>`. Required fields:

| Field | Meaning |
| --- | --- |
| `requestId` | Stable ID of this hop's ticket; the retry key |
| `correlationId` | The original request's ID, unchanged on every hop |
| `caller`, `returnRoute` | Immediate caller and where its confirmation and results return |
| `parentAddress` | The sending Gardener's address for the delegate's questions and start requests: its question card, relayed by Track a delegated task |
| `chainOfCommand` | The chain-of-command rule below, carried unchanged |
| `outcome`, `criteria[]` | Desired outcome and acceptance criteria |
| `scope`, `authority` | Project scope and the authority carried forward |
| `recipient` or evidence | A named recipient, or `document`, `resource` (repository/board URL) or `workPath` |
| `operation` (optional) | The one operation of the recipient's role that the task needs. `delegate-task` puts it into the command that loads the role. An operation that the role does not have returns the ticket unexecuted |
| `callbacks` (optional) | `{events, route}`; events from `queued`, `started`, `blocked`, `result-ready`, `cancelled` |
| `requiresAcceptance` (optional) | Adds the internal `result-ready` callback for acceptance |
| `reworkLimit` (optional) | Correction rounds that acceptance enforces: a whole number from 0, default 3. A ticket with only `limit`, in words, enforces none |
| `parent` (onward hop) | `{requestId, link}` of the upstream ticket |
| `preferences` (attached) | `{source, entries[{preference, value, confirmedBy, confirmedAt}]}`: the owner preferences that apply to the receiver. Omit it and `delegate-task` attaches this Gardener's own (`npm run gardener -- preferences`); a malformed value is `invalid` |

An incomplete ticket returns `returned-unexecuted` with the missing field names.
Nothing is resolved, dispatched or written.

### Chain of command

Every brief names its parent, the Gardener that sends it, with the address the delegate
uses for questions and start requests (`parentAddress`), and carries the rule
(`chainOfCommand`): the delegate sends its questions and start requests only to that
parent and never addresses the user (no questions, no buttons or offers to start work,
no waiting on the user). Fill both from this Gardener; a ticket missing either returns
`returned-unexecuted` naming the field and is not dispatched. On an onward hop put your
own address in the child ticket, never the upstream parent's, and carry the rule
unchanged (pass `--parent <upstream.json>`; a copied upstream address is `invalid`). A
delegate that addresses the user anyway is handled by Track a delegated task.
### Test mode

When `conduct` shows an `execution_mode` block, deliver nothing. `delegate-task` returns
`status: test-handoff` with a `handoff` entry: put it in your trace with its order, and
the test runner starts the child with its own test envelope. Never send the brief yourself.

### Message form

Every message to a delegate is a card (Assistant Base communication contract,
`docs/process/standards/agent-communication.md`):

1. **The brief.** Its first line is the `delegateMarker` that `delegate-task` returns
   (`Cadence delegate: role=<role> parent=<gardener>`). Its second line is the `firstAction`
   that `delegate-task` returns for an installed role: the command that loads it. Its third
   line is the `limit` that `delegate-task` returns: one attempt for each step, and at most 3
   rounds of review and correction. For other numbers put `limit` into the ticket, in words,
   and the correction rounds as `reworkLimit`; the line then says that. A smaller limit of
   the project always wins. Then comes a `## Request card` table with From → to, Request,
   Reply required and Callback. For a helper
   without a ticket, `npm run gardener -- brief <role> --operation <id>` returns the three
   lines. A message to a session that already works carries them without the marker.
2. **The Callback.** When a reply is required, attach the Callback
   (`# Callback: resume <you>`, from the Assistant Base `cadence-patterns/templates/callback-ticket.md`)
   with Return to, On arrival run and With this context filled. The delegate fills Result,
   Outcome and limitations, and Useful context, and sends it back as its reply.
3. **Questions.** A delegate's question comes to you as a Request card or question card with
   `sources_checked`. You answer it with a card, too.

The Assistant Base hooks, which `cadence-gardener hooks install` registers with the owner's
consent, enforce this:
- they read the marker;
- they turn an attempt to ask the person into a Request card to you;
- they redirect any message that is not a card.

### Intent (v2)

When the task record holds an Intent card (Assistant Base `cards/intent-card.md`),
the ticket carries `templateVersion: "v2"` and `intent`; without one it stays v1,
omits both and keeps its purpose in `outcome` (the card's `expected_outcome`).
`intent` holds only `objective` (never `unknown`), `constraintsVerbatim[]`,
`authorityEnvelope[{item, source}]`, `notGranted[]`, `decisionLevel{level, override}`,
`nonGoals[]`, `verificationRequired[]`, `ambiguities[{point, sourceToCheck}]` and
`originalReference{ref, sha256}`. Never forward the raw turn or the fidelity report.

Pass the parent you hold: `delegate-task --spec <ticket.json> --parent <parent.json>`,
the task record (with its `intentCard`) on the first hop, the received upstream
ticket on an onward hop. Copy `objective`, `constraintsVerbatim`, `nonGoals`,
`verificationRequired` and `originalReference` byte for byte, in order. Only narrow:
drop `authorityEnvelope` items or `ambiguities` (never reword them), keep every
`notGranted` item, never raise `decisionLevel` (`strict` < `ownership` <
`autonomous`) or add or change its `override`. A violation, or intent the parent
carried and the ticket dropped, returns `returned-unexecuted` naming
`intent.<field>` or `templateVersion`. A receiver replaces the how, never the
intent, and returns `changed: <what> · reason: intent`. When it cannot meet the
intent within its authority, it sends a question card to its caller
(the Gardener · Question card)
as a `blocked` event; it never reinterprets the intent.

## Choose the recipient

The first rule that applies decides:

1. **Document owner.** For a request about a document, its `owner`/`owners` field.
   Route to that owner through the Gardener chain with the page link, the user's
   request and the expected answer or change in the ticket.
2. **Project.** The project in `.cadence/projects.yaml` whose repository or board
   binding matches `resource` exactly.
3. **Child Gardener.** The child in `.cadence/gardener.json` whose scope contains
   `workPath`.

No rule applies, or several owners apply in the deciding rule: `blocked` with
`no-owner` or `ambiguous-owner`. Keep responsibility, dispatch nothing and resolve
ownership with the caller. If the scope has no Gardener, keep the work or establish
an authorized temporary Gardener with bounded scope.

## Hand off and confirm

1. `npm run gardener -- delegate-task --spec <ticket.json>` records the handoff as `pending-confirmation` in the local run
   checkpoint `.local/gardener/assignments/`. Deliver the returned `ticket`, which
   carries the attached `preferences`, through the
   project's bound transport (the child's `chat` reference or another binding).
   Ordinary queue processing starts the work: no start notice, no wake-up, no
   assumed host session API. The ticket never grants provider write access: the
   recipient hands every provider write to Publisher, the sole writer. No transport or readback is a gap with retained
   responsibility.
2. The receiver confirms queue placement to its immediate caller. Record it with
   `npm run gardener -- delegate-confirm --request-id <id> --receiver <receiving project id> --assignment <ticket link> --confirmed-at <ISO time>`.
   `--receiver` is the receiving project's ID exactly as the handoff record names
   its recipient: `recipient.id` from the `delegate-task` result (the project ID from
   `.cadence/projects.yaml` or the child ID from `.cadence/gardener.json`), or
   `recipient.name` for a named or document-owner recipient. Never use a display
   name or `<x>-gardener`; any other value returns `receiver-mismatch`.
   The confirmation record is request ID, receiving Gardener, linked assignment
   ticket and confirmation time. Only now is the handoff complete; it is also the
   first `queued` event for [tracking](../track-delegated-task/SKILL.md).
3. **Onward hops.** A Gardener that forwards the work fills a linked child ticket:
   a new `requestId`, the same `correlationId`, `parent` pointing at the upstream
   ticket and its own `returnRoute`. Each confirmation goes to its immediate caller.
4. **Callbacks.** Carry only the events the user selected, with their route, on
   every linked ticket. When the assignment requires acceptance, the internal
   `result-ready` callback is added even without user updates.

## Retry

Rerun `npm run gardener -- delegate-task --spec <ticket.json>` with the same ticket. A confirmed request ID returns
`already-queued` with the recorded confirmation; a pending one is resent
unchanged. A duplicate is never queued, and a different ticket under the same
request ID is a `request-id-conflict`. Reconcile receipts in the ticket history
before any retry.

## Return

Return to the immediate caller: the queue confirmation with request ID, receiver
and linked assignment, or the concrete missing ownership, input or transport with
retained responsibility. Apply queue priority and the authorized Emergency route of
the request standard; an urgency score alone does not authorize dispatch.
