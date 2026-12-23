## Request card

| Field | Value |
|---|---|
| From → to | <Gardener> → <hub name> |
| Request | Run work pool <id> (<new / addition N to id>); assign the items to your lanes |
| Goal | <what this pool achieves for the person, one or two sentences> |
| Current item | <the item to finish first: ids of its parts that can run side by side, and how many lanes they can use; "none unfinished"> |
| Lanes known | <N lasting + R reserve, from the hub board at revision <x>>; at least one ready later item per lasting lane that the current item cannot use, reserves take no later items |
| Permissions | <the task itself, a yes, or a standing permission that covers the items, named once; items add none> |
| Carried over | <item ids kept from the previous pool; ids dropped, each with its reason; "none"> |
| Limits | <privacy, places not to touch, shared resources> |
| Reply required | Yes: one Callback when every item has reported; questions, blockers, refused steps and a pool request (ready later items below the lasting lanes that the current item cannot use, or no current item left) at once |

### Items

| Id | Priority | Item | Inputs | Writes | Reads that others write | After | Done when | Lane (optional) |
|---|---|---|---|---|---|---|---|---|
| <P1> | <1> | <what to do> | <files, heads, texts, hashes> | <places; for a replaced text, the hash of its live text> | <places another item writes> | <ids or "—"> | <check a reviewer who did not write it can run> | <lane, or empty: the hub assigns> |

### Order at a glance

<One or two lines: what can start at once, what waits for what, where the pool narrows to one writer.>

# Callback: resume Gardener, <hub> pool <id>

- **Finishing:** <item> · lanes <n> · next: <step> · waits for: <what, or "nothing">
- **Status:** <hub> · pool <id> · done <N>/<M> · blocked <K> · questions <Q> · lanes busy <B>/<L> · next: <action>
- **Queue:** <N> ready items left; idle lanes: <names>
- **Items:** <id · outcome · reference · checked by the hub · limits; one line each>
- **Left over:** <id · why · smallest next step>
- **Work plan updates proposed:** <lines>
- **Free capacity:** <lanes free, and after what; "only one possible reviewer" if so>
- **Pool request:** <none, or the kind of work the idle lanes can take>
- **Refused steps:** <none, or the step and the route taken>
