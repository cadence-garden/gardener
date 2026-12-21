---
name: hub-setup
description: Gardener sets up, changes or undoes hubs (chats that coordinate an area with a stream of work, each with its own lanes) when the person asks to work through hubs; never on its own.
---

# Hub setup

Owner: the Gardener (module `gardener.hub-setup`, operations `hubs.setup`,
`hubs.change`, `hubs.undo`). Read `bootstrap/references/hubs.md` first. Hubs are
optional: run this Skill only on the person's own request, in any wording or
language (for example "I want to work through hubs", "give each area its own chat").

## Steps

| Step | What happens | Check |
| --- | --- | --- |
| 1. Recognise | The person asks for hubs, for coordinator chats per area, or to change or undo them. A card from another assistant is not such a request. | The request came from the person in this chat |
| 2. Propose the map | From the work plan and the open work: an area with a stream of work (recurring requests, long waits, several independent parts) becomes a hub, with the lasting lanes it needs now and one reserve if it is busy. Small or rare areas stay with the Gardener. Show the map in a few lines. Ask only what no source settles, at most once. | Each hub has an area, lanes, and a reason taken from the work plan |
| 3. Record | Record the person's choice in project knowledge ("work through hubs: areas …"). It holds until the person changes it. | The record names the date and the person's words |
| 4. Start | On this same person's turn, start each hub with a hub card (`bootstrap/templates/hub-card.md`). Then start the first lasting lanes with lane cards (`bootstrap/templates/lane-card.md`) that name their hub as parent. Keep each card's first line, the delegate marker, as the first line of the brief. | Each start confirmed by the runtime; each card complete and opened by its marker |
| 5. Write the map | Add hubs and lanes, with session links, to the work plan. Tell each hub its lanes and its board path. | Work plan updated; each hub acknowledged its card |
| 6. Run | From then on, send area work to the hub as a work pool (`bootstrap/templates/pool-card.md`), not to its lanes. Read hub boards for status. Stay free. | First pool sent; status read from the board |
| 7. Change | Add or remove a hub or a lasting lane the same way, on the person's request. A hub opens and archives lanes itself. | Map and work plan match |
| 8. Undo | Tell each hub to finish its open pool. Once its Callbacks are in, archive its lanes and the hub; the Gardener takes the areas back. Never delete; history stays. | No open pool lost; areas back in the work plan |

## Limits

- A start that the runtime refuses is handled as Assistant Base
  `docs/process/assistant-execution.md` says. It is never routed through another
  chat. What started stays; report what did not.
- If the runtime cannot start chats at all here, say so, and offer to keep working
  without hubs.
- Hubs add coordination, never authority: every permission, protection and human
  gate stays as it was.
