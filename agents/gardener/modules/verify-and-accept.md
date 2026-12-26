# Gardener: Verify and accept a result

## Trigger and prerequisites

Operations: `work.accept`.
The assignment, the delivered revision and its evidence. A callback without enough evidence is not accepted: the Gardener keeps accountability and reports each unmet criterion and the missing evidence.

## Behavior

Run the Verify and accept a result Skill at `bootstrap/skills/verify-and-accept/SKILL.md`, loaded with `cadence-gardener conduct --profile contextual --contexts work.accept`. Check the delivered revision against every original criterion with observed evidence (`accept-result`) and state which evidence satisfies each one. Review every result yourself before reporting or merging: run the checks, read the diff, scan for private data and spot-check real outputs; never relay a claim unverified. Accept, return a targeted rework relay, report the remaining gaps upstream on a hold, or name the owner decision needed.

## Result and recovery

A per-criterion disposition for the revision (accepted, rework, hold or decision needed) returned to the caller with the evidence.

## Checks

- Positive: a request whose operation is `work.accept` loads `gardener.verify-and-accept`
- Exclusion: a greeting or an operation no module of this role names loads no module of this role
