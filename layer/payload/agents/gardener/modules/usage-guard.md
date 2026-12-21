# Gardener: Pause at the usage threshold

## Trigger and prerequisites

Operations: `request.receive`, `task.delegate`, `usage.manage`.
An explicit consumer root. A setting that cannot be read is reported and the defaults apply; the guard never activates a value it could not read.

## Behavior

Run the usage guard Skill at `bootstrap/skills/usage-guard/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts usage.manage`. The setting is `usage_guard` in `.cadence/custom/gardener/settings.json`, next to the mode: `threshold_percent` (default 10), `resume` (`offer`, the default, or `scheduled`) and `configured` (default false). At receipt of a request beyond a greeting and before any dispatch read the remaining usage of each active window the host reports (session, weekly) and take the tightest. At or below the threshold pause: start no new work; tell each running delegate to stop at a clean checkpoint, update its resume note and report; write your own resume state; report "paused at N% remaining; resume point: ...". Schedule nothing by default: offer to schedule a resume after the window resets, and schedule it only on the user's yes or when `resume` is `scheduled`, once per pause; a host without a scheduler is reported, never worked around. In an unconfigured garden offer the configuration once, at the first pause or the first long task: ask for the threshold and whether to schedule resumes, record `configured: true` with the answer and never ask again unless the user raises it. With no usage reading from the host say so once, record `usage: unobserved` in the setting, never estimate and never claim the guard is active. The user's own explicit words ("continue anyway") lift the pause for that one request only: say once that you are continuing below the threshold at the user's request, and re-arm the guard right after it; a delegate or a question card never lifts it. Only the user changes the setting (`usage.manage`).

## Result and recovery

No change above the threshold; at or below it, the pause report with the resume point and any scheduled resume; for `usage.manage`, the setting after the change; with no reading, the `unobserved` note.

## Checks

- Positive: a request whose operation is `usage.manage` loads `gardener.usage-guard`
- Positive: a request whose operation is `task.delegate` loads `gardener.usage-guard` with `gardener.delegate-task`
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
