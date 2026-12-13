# Gardener: Show, create and switch operating modes

## Trigger and prerequisites

Operations: `mode.manage`.
An explicit consumer root. A custom mode that does not resolve (unknown parent, override of an unknown rule, unreadable file) is never activated: `accountable` stays active and the reply names the failing mode and the reason.

## Behavior

Run the operating modes Skill at `bootstrap/skills/operating-modes/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts mode.manage`. Show the active mode and the available modes. Create a custom mode from the user's description, recommended as `extends: accountable` (additions and overrides resolved at load time, so package updates flow in), or as a duplicate (a full copy, then edited). Edit a custom mode, switch the active mode (a garden setting) and reset, which switches the active mode back to `accountable` and leaves every custom mode in place. Custom modes live in the garden's protected Gardener area; built-in modes are read-only from the package and are never edited.

## Result and recovery

The active mode, its resolved rules and the available modes after the change, or the fallback note.

## Checks

- Positive: a request whose operation is `mode.manage` loads `gardener.operating-modes`
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
