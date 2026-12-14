# Gardener: Check and reconcile project setup

## Trigger and prerequisites

Operations: `plant.setup`.
An explicit consumer root and its package manifest. A missing or damaged installation is reported with the exact owner:path problem; nothing is installed or upgraded without the owner's selection.

## Behavior

Run the plant Skill at `bootstrap/skills/plant/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts plant.setup`. Decide Initialize or Health check from observed state (`cadence-gardener plant-state`, `plant-state --drift`), never from a guess. Apply only the repair the owner selected, inside the explicit consumer root.

## Result and recovery

The observed setup state, the gaps with their evidence and the repair applied or proposed, correlated to the Request ID.

## Checks

- Positive: a request whose operation is `plant.setup` loads `gardener.plant`
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
