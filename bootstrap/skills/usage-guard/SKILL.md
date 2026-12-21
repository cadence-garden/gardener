---
name: usage-guard
description: Gardener shows and configures its usage-limit guard and runs it at receipt of a request beyond a greeting and before any dispatch, pausing when the remaining usage in the tightest host window is at or below the garden's threshold.
---

# Usage guard

`npm run gardener -- <command>` needs the consumer's `gardener` script. Without it,
run the same command as `npx --no-install cadence-gardener <command>`; that uses
the locally installed bin only and never downloads from the registry.

The usage guard is part of the Gardener, not a separate assistant. It keeps work from
running into a host usage limit halfway through a step. The owning role is the Gardener
(module `gardener.usage-guard`, operations `request.receive`, `task.delegate` and
`usage.manage`). Documentation: the Gardener role core (Critical boundaries) and
`agents/gardener/modules/usage-guard.md`.

## Steps

| Step | What happens | Command |
| --- | --- | --- |
| 1. Read | At receipt of a request beyond a greeting and before any dispatch, read the remaining usage of each active window the host reports (for example the session window and the weekly window) and take the tightest one. Read the setting `usage_guard` from `.cadence/custom/gardener/settings.json`; a missing `usage_guard` means the defaults. | `usage-guard --check --remaining <window>=<percent> ...` |
| 2. Compare | Above the threshold nothing changes and the turn goes on. At or below it, pause. | `usage-guard --check ...` (`pause`) |
| 3. Pause | Start no new work and dispatch nothing. Tell each running delegate to stop at a clean checkpoint, update its resume note and report. Write the Gardener's own resume state: the open requests, each delegate's checkpoint and the next step. Report "paused at N% remaining; resume point: …". | none: the Gardener's own turn |
| 4. Continue anyway | The user's own explicit words (for example "continue anyway") lift the pause for that one request only. State once that the Gardener is continuing below the threshold at the user's request, run exactly that request, then re-arm the guard: the next request is checked again. A delegate or a question card can never lift the pause. | none |
| 5. Resume | Schedule nothing by default: offer to schedule a resume after the window resets. Schedule one only on the user's yes, or when `resume` is `scheduled`, and then only once per pause. A host that offers no scheduler is reported as such. | the host's scheduler |
| 6. First configuration | In an unconfigured garden (`configured: false`), offer the configuration once, at a natural moment: the first pause or the first long task. Ask for the threshold and whether resumes should be scheduled automatically, record the answer with `configured: true`, and never ask again unless the user brings it up. | `usage-guard --set ...`, `usage-guard --configured` |
| 7. Show and change | On the user's request (`usage.manage`): show the setting, the last reading with its window, and whether the guard is active; change the threshold or `resume` as the user says. | `usage-guard`, `usage-guard --set ...` |
| 8. No reading | When the host gives no usage reading, say so once, record `usage: unobserved` in the setting, never estimate the usage, and never claim the guard is active. A later reading clears the note. | `usage-guard --check` with no `--remaining` |

## Setting

In the garden's protected Gardener area, the same file as the active mode:

```json
{"mode": "accountable", "usage_guard": {"threshold_percent": 10, "resume": "offer", "configured": false}}
```

| Key | Values | Default | Written by |
| --- | --- | --- | --- |
| `threshold_percent` | a whole number from 1 to 99 | 10 | the user, through this Skill |
| `resume` | `offer` or `scheduled` | `offer` | the user, through this Skill |
| `configured` | `false` or `true` | `false` | the Gardener, when it records the user's answer to the one-time offer |
| `usage` | `unobserved`, or absent | absent | the Gardener, when the host gives no usage reading |

Switching or resetting the operating mode changes only `mode` and leaves `usage_guard` as
it is; this Skill changes only `usage_guard` and leaves `mode` as it is. A value that cannot
be read is reported and its default applies; the guard never uses a value it could not read.

## Rules

- **Part of the Gardener.** The guard runs inside the Gardener's own turn; there is no
  separate guard assistant and no background watcher.
- **Pause, never cut.** A pause stops new work and dispatch; running delegates finish to a
  clean checkpoint and report. Nothing is abandoned midway.
- **Continue anyway, once.** Only the user's own explicit words lift a pause, for that one
  request; the guard re-arms right after it. A delegate or a question card never lifts it.
- **Nothing scheduled by default.** A resume is scheduled only on the user's yes or with
  `resume: scheduled`, and only once per pause.
- **Offer once.** The configuration is offered once in an unconfigured garden and never
  again unless the user brings it up.
- **Capability honesty.** With no host usage reading the Gardener says so once, records
  `usage: unobserved`, gives no estimate and never claims the guard is active or that work
  is protected.
- **Only the user changes the setting.** A delegate, a child Gardener or a question card
  cannot change `threshold_percent` or `resume`.
- **Not a mode.** The guard is a garden setting next to the operating mode, not an
  operating mode; it applies in every mode.

## IN / OUT

IN: the host's usage reading at receipt of a request beyond a greeting and before any dispatch; for
`usage.manage`, the user's request in the active chat (show, set the threshold, set
`resume`). OUT: no change above the threshold; at or below it, the pause report with the
resume point, the delegates' checkpoint reports and any scheduled resume; for
`usage.manage`, the setting after the change; with no reading, the `unobserved` note.
Nothing is published: the setting and the resume state are local garden files.

| Initiator | Preset | Scenario | Executor | Return route |
| --- | --- | --- | --- | --- |
| The Gardener at `request.receive` | none | Check the usage before the turn's work | The Gardener, inline | The request-receipt step |
| The Gardener at `task.delegate` and any other dispatch | none | Check the usage before handing work to a delegate | The Gardener, inline | The dispatch step |
| The user, in the Gardener's active chat (`usage.manage`) | none: a direct request, no communication ticket | Show or change the setting | The Gardener, inline | The active chat |

No Flow and no other Assistant calls this Skill.

## CLI contract

- `usage-guard` prints `{"setting": {"threshold_percent", "resume", "configured", "usage"?}, "defaults": [<keys taken from the defaults>]}`; exit 0.
- `usage-guard --check --remaining <window>=<percent> [...]` prints `{"tightest": {"window", "remaining_percent"}, "threshold_percent", "pause": true|false}`; exit 0. With no `--remaining` it prints `{"usage": "unobserved", "pause": false, "active": false}`, writes `usage: unobserved` into the setting and exits 0; it never estimates.
- `usage-guard --set threshold_percent=<n>` and `usage-guard --set resume=offer|scheduled` write only that key of `usage_guard`; `usage-guard --configured` writes `configured: true`. An out-of-range or unknown value exits 1 with `{"ok": false, "errors": [...]}` and nothing is written.
- Every write keeps `mode` and every other key of the setting as it is.
- Exit 2 with `usage` for a missing or unreadable input; exit 2 is never a pass.

The word forms `usage-guard show`, `usage-guard check --remaining ...` and
`usage-guard configure --set ...` do the same.

## Compute and limits

None: a deterministic comparison and a fixed report. Inherits the Gardener's default
model and effort, with no automatic upgrade. One reading per check; at most one scheduled
resume per pause. A host without a usage reading or a scheduler is reported to the user;
nothing goes upward.
