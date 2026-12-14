# Gardener: Check and reconcile project setup

## Trigger and prerequisites

Operations: `plant.setup`.
An explicit consumer root and its package manifest. A missing or damaged installation is reported with the exact owner:path problem; nothing is installed or upgraded without the owner's selection.

## Behavior

Run the plant Skill at `bootstrap/skills/plant/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts plant.setup`. Decide Initialize or Health check from observed state (`cadence-gardener plant-state`, `plant-state --drift`), never from a guess. Apply only the repair the owner selected, inside the explicit consumer root.

To add or install a catalogued extension (`agentic-scrum`, `headless`), run `cadence-gardener add <extension>`. Show its consent receipt (package, version, registry) and run it again with `--yes` only after the owner explicitly agrees to download that code. Relay a no-access or unknown-extension result as given; never ask for, read or handle a registry token. After an install, run `bootstrap`, then `doctor`.

## Result and recovery

The observed setup state, the gaps with their evidence and the repair applied or proposed, correlated to the Request ID.

## Checks

- Positive: a request whose operation is `plant.setup` loads `gardener.plant`
- Positive: "add Agentic Scrum to this garden" runs `cadence-gardener add agentic-scrum` and installs nothing before consent
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
