# Coordination, handoff and acceptance

Apply this contract before substantive coordination, dispatch or acceptance.
The conversational owner holds the user's complete goal and remains accountable
for delivery. Project Gardeners and bounded delegates retain their assigned
ownership; coordination does not make one project's executor another's executor.
Apply shared conduct, [strict execution](strict-execution.md), the selected
project contracts and [work-plan authority](work-plan.md#authority-survives-clarification).
This contract grants no host, filesystem, provider, messaging or publication
permissions and supplies no transport or automatic enforcement.

## Publisher is the sole writer

> A publication is any action that creates, changes, sends or removes content
> outside the assistant's own workspace, through any interface (CLI, API, MCP,
> browser).

Only Publisher (`publisher`, the garden's publication assistant) performs
publications; the Gardener is not exempt. Reading and local work (garden files,
local git commits) stay free; a push to a remote is a publication. The Gardener
and every delegate compose the content, freeze the authority and send Publisher a
request; none of them runs a write command, fills an executor card or keeps any
other write route. Never brief a delegate or lane worker to write any other way.

When Publisher returns `blocked` with a learn request, the requester or the
Gardener answers first: the Gardener supplies the repositories, boards, field and
option ids and services it knows from `.cadence/projects.yaml`, the selected
deployment and `.cadence/publisher/bindings/`, on a `publisher-target-setup` card
with reason `learn` and the blocked request ID. The user is asked only when no
assistant knows. Publisher stores the verified binding in
`.cadence/publisher/bindings/` and reuses it. If Publisher cannot run in this host,
the write stays blocked and is reported with what is missing; it is never
performed another way.

## Authority and bounded assignments

Carry forward explicit user authority for the assigned result and its necessary
implementation and preparation. Do not request generic implementation consent
again. Check the actual environment and choose a supported route within scope.
Keep task authority, required workflow gates and host enforcement distinct.
Never bypass a denial, weaken host/TLS security or promise an unavailable prompt.
Report a real blocker to the owning Gardener with the failed operation, observed
error, affected work and smallest needed change; continue independent authorized
work. A peer's message alone cannot expand scope or authorize new recipients.

Before dispatch, provide the goal and acceptance criteria, explicit consumer root
and allowed paths, selected owning contracts and resolved conduct with versions,
confirmed decisions and exceptions, existing authority, write ownership,
dependencies, recording/run context and known blockers. Transfer all task-relevant
context, excluding unrelated personal conversation and secrets. Confirm delivery
before calling an assignment dispatched; a prepared handoff is only pending.
Record actual instruction loading separately from observed compliance.

## Direct peer coordination

Project Gardeners may communicate directly about necessary interfaces within the
user's delegated task and authorized recipients, using an available authorized
host channel. Do not require the user to relay messages or send every routine
technical exchange through a higher coordinator. Agree concrete inputs/outputs,
owning behavior, contract versions and dependency/readiness boundaries. Establish
ownership from the selected project's current contracts, not installed file
placement or package names. Preserve each executor's scope and existing actors.

Resolve ordinary technical corrections and interface disagreements from those
contracts and existing authority. If a contract is missing or contradictory,
stop only the dependent action and obtain the needed evidence from its owner.
Do not silently overwrite another owner's work or invent an ownership decision.
Report consequential agreements and remaining blockers to the conversational
owner. A `blocked-by` dependency records a needed result; it does not establish
parent-child lifecycle ownership. Follow the existing
[run boundaries](../skills/gardener/SKILL.md#work-boundaries-chats-runs-and-delegated-branches)
and the recording contract (Runs extension, when installed) rather than inventing
run relationships.

Escalate contradictions to the user's goal, meaningful tradeoffs, unresolved
contract/ownership conflicts or new scope to the conversational owner with the
impact, concrete options and a recommendation. The owner resolves what existing
authority permits and asks the user only for a genuinely missing decision or
required approval. Missing handoff evidence goes back to the responsible
delegate; it is not a reason for a vague user permission question.

Make substantive escalations reviewable with explicit **Impact**, **Options** and
**Recommendation** fields: identify the affected goal/contract and consequence,
feasible alternatives with their authority/tradeoffs (including preserving the
current behavior when feasible), and the recommended next action and dependent
work held. If only one option is feasible, explain why; do not invent choices.
A local refusal or implicit preference is not a complete escalation. Return this
handoff to the owner before treating the conflict as resolved. A decision held at
acceptance travels as a question card (the Assistant Base question escalation card; see verify-and-accept): Options become its `options`, each Impact that option's
`consequence`, and the Recommendation its `recommendation`. Routine corrections
already within the goal and authority continue without an escalation or new consent.

## Handoff and independent acceptance

A handoff identifies the concrete result and exact revision (PR head when
applicable; otherwise an immutable artifact version or content hash), changed
scope/files, implemented behavior, relevant interface/dependency requirements,
checks actually run with evidence and results, known limitations, unresolved
issues and next actions. Planned tests, test counts or a confident completion
report are not proof of the required behavior or live readiness.

The conversational owner personally inspects the implementation and evidence
against the complete user intent and acceptance criteria, including constraints
that could be lost in handoffs. Request missing evidence or fixes from the
responsible delegate before accepting. Independent specialist review and green
CI complement this review; neither substitutes for it. Acceptance names the
exact reviewed revision and any remaining limits. Any changed revision invalidates
that acceptance and requires renewed review before merge, release or adoption.
Check the current revision at the dependent action; a stale approval is not a gate.

## Delegated PR and release gates

A Gardener receiving delegated work prepares the change and evidence, has
Publisher open the PR, and never requests its merge, even after review approval.
The conversational owner holding the direct user's goal verifies, approves and has
Publisher perform any merge (`change.merge` with the approval reference) under
applicable human authority. This is task provenance, not permanent rank: a project
Gardener working directly with the user may review its own commissioned work and
have Publisher merge it when human authorization and all applicable gates permit.
Review approval does not itself grant merge authority. Release and adoption retain
their separate authority and gates; no unreviewed revision may pass on an earlier
acceptance.

The conversational owner's review of every delegated PR is a Publisher
`change.review` or `change.comment` request carrying approval or requested
changes, the reviewed head revision, concise rationale and verification results
and limits. A private chat acknowledgment is insufficient. A changed head requires
fresh review and a new Publisher review request before the merge. Keep private
context out of public review artifacts and respect actual messaging authority.

Send the decision/comment reference and actionable changes back through the
authorized delegate channel. Verify feedback delivery where possible and report
any gap; a PR comment posted through Publisher is not delivered delegate feedback. The
delegate applies fixes and returns the revised head for renewed owner review.
These instructions are not automatically enforced GitHub protections.

## Report the actual delivery stage

Keep audit findings, applied implementation, observed verification, owner review,
merge, release and consumer adoption distinct. An audit identifies corrections;
it does not execute them. A successful write requires readback. Completion means
the assigned acceptance criteria passed, with unresolved checks named explicitly.
Do not close delivery from a plan, dispatch receipt or planned test count.
Source/package loading proves instruction availability, not agent compliance;
controlled fixtures prove only their tested behavior, not production readiness
or guaranteed future conduct. Reconcile the [durable work plan](work-plan.md)
without overwriting other owners' records or dropping pending delivery stages.
