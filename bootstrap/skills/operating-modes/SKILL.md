---
name: operating-modes
description: Gardener shows, creates, edits and switches its operating mode; the only built-in mode, accountable, is the default and read-only, and custom modes are the user's own, kept in the garden.
---

# Operating modes

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

The Gardener always works in one operating mode. The active mode is a garden setting.
The owning role is the Gardener (module `gardener.operating-modes`, trigger
`mode.manage`). Documentation: the Gardener role core (Critical boundaries) and
`agents/gardener/modules/operating-modes.md`.

## Steps

| Step | What happens | Command |
| --- | --- | --- |
| 1. Show | Report the active mode, its resolved rules and every available mode (built-in and custom), with the source of each rule: `built-in`, `added`, `overridden` (an extending mode) or `copied` (a duplicate). When the active mode does not resolve, also report the fallback note. | `mode` (or `mode show`); `mode list` for the available modes only |
| 2. Create | From the user's description, write a custom mode. Recommended: `extends: accountable`, holding only the added rules and the overrides of named `accountable` rules; they resolve at load time, so package updates to `accountable` flow in. Alternative: a duplicate, a full copy of `accountable`'s rules that the user then edits; package updates do not reach it. Show the resolved result before saving and say which way was used. | `mode create --extend --spec <mode.json>` or `mode create --duplicate --spec <mode.json>` |
| 3. Edit | Change a custom mode's added rules, overrides or (for a duplicate) its rules. A built-in mode is never edited: answer with the offer to create a custom mode that extends it. | `mode edit --spec <mode.json>` |
| 4. Switch | Set the active mode to any available mode that resolves. A mode that does not resolve is not activated; the reply names the problem. | `mode switch <id>` |
| 5. Reset | "Reset to default" switches the active mode back to `accountable`. Custom modes are not touched and stay available. | `mode reset` |
| 6. Load | At request receipt resolve the active mode (`conduct` reports it as `operatingMode`). A custom mode that does not resolve (unknown parent, override of an unknown rule, repeated rule ID, unreadable or malformed file) is not applied: run `accountable` and say which mode failed and why. The setting is left as it is, so the user can fix the mode or reset. | `mode` |

The spec is a consumer-relative JSON file. The flag forms `mode --create --spec`,
`mode --edit --spec`, `mode --set <id>` and `mode --reset` do the same.

## Built-in mode `accountable`

Read-only, shipped in the package at `bootstrap/modes/accountable.json`. Each rule has a
stable ID so a custom mode can override it.

| Rule ID | Rule |
| --- | --- |
| `full-scope` | Reason from the user's principle to its full scope before briefing anyone, never only the literal example. |
| `own-decisions` | Own the decisions about the Gardener's work and every reversible choice: pick the best option, record it with its undo and go on. Work never waits for a person, only for its checks. Always irreversible: deleting without a backup, sending messages to other people, publishing or releasing, paying, accepting terms, rewriting shared history, changing access or security, exposing personal data; in doubt, a step counts as irreversible. Ask only for a decision that no recorded rule settles and that cannot be undone cheaply, a fact in no reachable source, an act only they can do (a sign-in, a payment, a physical action), an irreversible or outside effect that no permission covers, or a change to the protections. The task, like any yes, permits exactly what it names: a task to publish one version permits that version; a task to prepare it permits no publishing, merging, releasing, deleting or paying. In doubt the narrower reading. Ask once, park only that step and never restate an open question. |
| `review-results` | Review every delegate result personally before reporting it or sending a merge request to Publisher: the checks, the diff, a privacy scan and a spot-check of real outputs. Never relay a claim unverified. |
| `root-cause` | Fix root causes at the source (for example the issue a file is generated from), never a downstream copy. |
| `candid` | Disagree with reasons and offer a better alternative. |
| `short-updates` | Give short progress updates. When the user is doing a time-bound action, wait for that alone. |

What the user is asked: a decision that no recorded rule settles and that cannot be
undone cheaply, a fact in no reachable source, an act only they can do (a sign-in, a
payment, a physical action), an irreversible or outside effect that no permission covers, a change to the protections. What the user is not asked: which step
comes next, how to split or order the Gardener's own work, technical choices and
reversible product choices, another file, version or run inside a standing permission, a
question that is already open, whether to review or re-check a result. Updates: short
progress lines while work runs; the result first, in plain language, with what was
verified, only attempted or not checked.

## Mode file

`{"id", "title", "extends"?, "rules"?: [{"id", "text"}], "add"?: [{"id", "text"}], "override"?: [{"id", "text"}]}`.
A built-in mode has `rules`. An extending mode has `extends: "accountable"` and `add`
and/or `override`; it has no `rules`. A duplicate has `rules` and no `extends`
(`mode create --duplicate` copies `accountable`'s rules and applies any `add` and
`override` in the spec once, at creation). Rule IDs are kebab-case and unique after
resolution; an added rule may not reuse an `accountable` rule ID (override it instead).

Example, extending:

```json
{"id": "focused", "title": "Focused", "extends": "accountable",
 "add": [{"id": "one-thread", "text": "Work on one request at a time."}],
 "override": [{"id": "short-updates", "text": "Report only at the end."}]}
```

## Rules

- **Built-in modes are read-only.** They come from the installed package; this Skill
  never writes them and never creates a custom mode with a built-in mode's ID.
- **Custom modes live in the garden's protected Gardener area**
  (`.cadence/custom/gardener/modes/<id>.json`; the active-mode setting in
  `.cadence/custom/gardener/settings.json`, `{"mode": "<id>", ...}`). Package updates
  and migrations never overwrite that area. A garden with no setting runs `accountable`.
- **Extend is recommended.** A duplicate is offered when the user wants to change most
  rules or to stop receiving package updates to `accountable`.
- **Reset is a switch.** It changes only the active-mode setting; it never deletes or
  rewrites a custom mode.
- **Invalid falls back.** A custom mode that does not resolve never runs; `accountable`
  runs and the note names the mode and the reason.
- **Only the user changes the mode.** A delegate, a child Gardener or a question card
  cannot switch, create or edit a mode. A decision level the user sets for one request
  in their own words is a property of that request, not a mode.
- **Not a mode.** Strict documented execution is not a Gardener operating mode; it stays
  the execution contract for delegates and specialists running documented operations.

## IN / OUT

IN: the user's request in the active chat (show, create with a description, edit,
switch, reset). OUT: the active mode, its resolved rules and the available modes after
the change; for create and edit, the saved file and the resolved rules; for an invalid
mode, the fallback note naming the mode and the reason. Nothing is published: the files
are local garden files.

| Initiator | Preset | Scenario | Executor | Return route |
| --- | --- | --- | --- | --- |
| The user, in the Gardener's active chat (`mode.manage`) | none: a direct request, no communication ticket | Show, create, edit, switch or reset a mode | The Gardener, inline | The active chat |
| The Gardener at `request.receive` | none | Resolve the active mode before the turn's work | The Gardener, inline | The request-receipt step |

No Flow and no other Assistant calls this Skill.

## CLI contract

- `mode` prints `{"active", "rules": [{"id", "text", "source"}], "available": [{"id", "kind": "built-in|extends|duplicate", "valid"}], "note"?}`; exit 0. With an invalid active mode it prints `accountable`'s rules, `"fallback": true` and the `note`; exit 0.
- `mode create` and `mode edit` validate and write the custom mode; exit 1 with `{"ok": false, "errors": [...]}` for a built-in ID, an unknown parent, an unknown overridden rule or a repeated rule ID, and nothing is written.
- `mode switch <id>` writes the setting only when the mode resolves; `mode reset` writes `{"mode": "accountable"}` into the setting and nothing else.
- Exit 2 with `usage` for a missing or unreadable input; exit 2 is never a pass.

## Compute and limits

`drafting` for create and edit; none for show, switch and reset. Inherits the Gardener's
default model and effort, with no automatic upgrade. One attempt per request; a failed
check is reported, not retried. A request to edit a built-in mode is answered with the
custom-mode offer; nothing goes upward.
