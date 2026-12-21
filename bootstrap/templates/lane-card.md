Cadence delegate: role=<lane name, one word; an installed role only if it works as that role> parent=<hub session id>

## Request card

| Field | Value |
|---|---|
| From → to | <hub> → <lane name> |
| Lane | <lasting: the part of the area it holds / temporary: the stream and its end condition> |
| Request | <the item, copied as it is from the pool: what to do> |
| Inputs | <files, heads, texts, hashes> |
| Writes | <the only places this lane may change; its worktree or branch> |
| Reads that others write | <places another lane changes> |
| Done when | <check a reviewer who did not write it can run> |
| Parallel | <what the lane may split among its own agents; what must wait> |
| Limits | <shared resources, privacy, places not to touch> |
| Reply required | Yes: a Callback when done or stuck; questions and blockers at once; "free" when it can take more |
| Callback | # Callback: resume <hub>, <item id> / **Outcome:** <DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED> / **Result:** <reference> / **Checks:** <with output> / **Not checked:** <you fill> / **Refused steps:** <you fill> / **Proposed updates:** <board, work plan, outside writes> / **Free:** <yes / no> |
