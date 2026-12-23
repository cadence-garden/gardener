# Hubs

Optional. Use this only when the person has asked to work through hubs, or as a hub
or lane. Setting up, changing or undoing hubs: Skill `hub-setup`.

A **hub** is a chat that coordinates one area with a stream of work. A **lane** is a
chat under a hub: **lasting** (holds a part of the area and is reused) or
**temporary** (one stream, archived once accepted). Any chat may also use agents.
Helpers, chats and their lifecycle follow Assistant Base: "Work side by side"
(`parallel-agents.md`), "Several delegates and helper chats" (`delegation-status.md`)
and refused starts (`docs/process/assistant-execution.md`). This module adds only
what is specific to hubs.

## Lines

- Gardener → hub → lane. Work flows down and results flow up, one level at a time;
  a lane never reports past its hub, and its questions go to its hub (Assistant Base:
  ask only your parent; cards and Callbacks as there). Direct peer
  coordination (`coordination.md`) is for Gardeners of different projects; hubs and
  lanes keep to these lines.
- The card, not the runtime's tree of sessions, sets who reports to whom.
- The brief that starts a hub or lane opens with the exact delegate marker line
  (Assistant Base: `docs/process/standards/agent-communication.md`), with nothing before
  it and `role` and `parent` each one word. `role` names an installed role or one of this
  project; for work that needs no role of its own it is `delegate`, never a made-up name.
  The chat's own name stands in the card under From → to. The card's second line brings
  the chat its rules: the command that loads its role, or for `delegate` both cores.
  Without the marker the new chat takes itself for the top Gardener. A hub or lane works
  from its card and does not run the top Gardener's start command. A card to a chat that
  already works carries no marker.
- A hub answers to its parent for everything its lanes deliver, and reads each
  result before it counts.

## A hub stays free

A hub reads cards, divides, briefs, reviews, accepts and keeps its board. Anything
that would make the next card wait goes to a lane or an agent.

## Finishing first

While a hub has unfinished work, one named item is its **current item** until it is
released, or accepted where nothing is released.

- The hub first splits the current item into parts that can run side by side, and gives
  them as many lanes as they can use: at least one, and none that would only wait.
- Only the remaining lanes get later items. When the current item can use more lanes,
  the hub calls them back. A lane comes when its running step has ended and the state
  and next step of its item are written down; the hub puts that item back in the queue.
- The current item goes first for what lanes share: reviewers, machines, publishing and
  the hub's attention. First means next in turn: it interrupts nothing that already
  runs. Elsewhere later items do not wait for it.
- While the whole current item truly waits, the hub gives its last lane the item nearest
  to done that no other lane holds; then the lane returns. The lane starts nothing new.
- After the release the hub names the next current item in the same turn: the unfinished
  item nearest to done, otherwise the next ready item. The Gardener or the person may
  name another.

## Rights

- A hub may open, reuse and archive its own lanes, and give its lanes the same rights
  for a lasting sub-area. Otherwise a lane uses agents.
- Reuse comes first. Before opening a lane, look on the board for an idle one of the
  subject whose context is not full.

| Situation | Do |
|---|---|
| A fitting lane is idle (for a later item: no reserve lane) | Send the item there |
| All busy; the item is independent and lasts or waits | Open a lane (temporary for one stream) |
| All busy; the item can wait | Queue it on the board |
| A lane is full or has drifted | A fresh lane with a hand-over note; archive the old one |
| One-off work without waits | An agent |

A hub never opens a second assistant in charge. Writes outside the garden,
acceptance of its own work and refused steps follow the laws and Assistant Base as
for every assistant.

## Starting chats

Starting a chat may be refused, for example on a turn that another assistant's
message began. A refusal is handled as Assistant Base says. Keep starts rare:

- open lasting lanes ahead, on the person's own turn;
- reuse lanes, and keep a reserve lane per busy hub;
- go on with independent work meanwhile, by agents where that helps; the part that
  needed the refused start stays held.

## The hub board

Each hub keeps one board file, and only the hub writes it:

- on top, the current item: its parts and lanes, next step and what it waits for;
- then, per lane: session, lasting or temporary, state (busy, free, or waits for X),
  current work, and the end condition of a temporary lane;
- last, the queue.

The board takes the place of the work plan for a hub. Where a text that loads with this
module tells its reader to record, keep or reconcile something in the work plan, a hub
does it on its board and proposes what the work plan needs in its Callback to its
parent; a lane puts it into its Callback. Only the Gardener writes the work plan. The
Gardener reads boards instead of asking how work is going.

## Communication

**Lane → hub**

- A Callback when an item is done or stuck: status, result reference, checks with
  their output, what is not checked, refused steps, and proposed updates for places
  the lane does not own.
- A question card, or a Callback with `BLOCKED` when the whole item is stuck, at once.
- "Free" when it can take more. In the same turn the hub assigns a part of the
  current item that the lane can use, otherwise, unless it is a reserve lane, the next
  ready later item, and writes the board; a lane never takes an item by itself.

**Hub → Gardener**

- One Callback per pool, after every item has reported and was reviewed. It opens
  with the current item:
  `Finishing: <item> · lanes <n> · next: <step> · waits for: <what or "nothing">`.
  Second line, the status line:
  `<hub> · pool <id> · done N/M · blocked K · questions Q · lanes busy B/L · next: <action>`.
  Third line: `Queue: N ready items left; idle lanes: <names>`.
  Then, per item: outcome, reference and what the hub checked. Then leftovers,
  proposed work-plan updates and free capacity. A hub with only one possible
  reviewer says so there.
- At once: a question only the Gardener or the person holds, a blocker of the whole
  pool, a refused step or start, and a **pool request** when ready later items
  fall below the lasting lanes that the current item cannot use, or when no current item
  is left; it names the kind of work the idle lanes can take.

**Gardener → hub: a work pool** (`bootstrap/templates/pool-card.md`)

The Gardener answers a pool request with an addition to the pool, or with the reason
there is none. The items follow the handoff rules. A pool adds only:

1. The current item, split into parts, and at least one ready later item per lasting
   lane it cannot use. Reserve lanes take no later items; they are for the unplanned
   and for the current item. A pool that cannot fill the lanes says why.
2. `after: <ids>`. The hub may serialise more for a stated reason, never less.
3. Every item has `writes` (for a text it replaces: the hash of the live text it
   starts from) and `reads that others write`.
4. "Done when", checkable by someone other than the author.
5. Priority is a rank, not a date. Ranks order the later items.
6. The permissions that cover the items are named once; items add none.
7. One open pool per hub; additions may come at any time, before the queue is empty.
   Leftovers are carried over by id or dropped by name.
8. Optional pre-assignment of items to lanes.

## Area extensions

A package that serves an area may add its own context: its places, what divides,
its single writers, its limits. A package above the Gardener declares
`extends: ['gardener.hubs']`. A package the Gardener depends on states its facts for
"several instances side by side" and names no hub; the Gardener or the project layer
binds it. This module names no hub type.
