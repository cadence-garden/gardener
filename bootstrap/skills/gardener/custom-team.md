# Custom agents and flows

Read when proposing or building a project agent or flow. Both live in this project,
follow the installed custom-role contract (`.cadence/roles/custom/README.md`) and
remain project-owned. Runtime activation and UI discovery need their own evidence.

## A custom agent

`.cadence/roles/custom/<agent-id>/config.yaml`, beside its behavior document
`agent.md` in the same folder:

```yaml
schema:
  layer: project_config
  library_role: custom
  abstract: .cadence/roles/custom/<agent-id>/agent.md
  version: "1.0.0"
config:
  id: <agent-id>                 # lowercase-with-dashes
  agent: <Display Name>
  purpose: <one sentence: what it does for this project>
  status: proposed               # proposed | active | retired
  parent: <core role id>         # optional: works as that role's delegate
  compute: {class: drafting}     # Plant compute class
placements:                      # optional: extra steps in existing flows
  - flow: <flow key>             # for example source-development
    after: <step id>             # the flow step it follows
    step: <new step id>
    title: <short step title>
proposal:
  by: gardener
  need: <the project need, in one sentence>
  evidence: [<doc path, issue or run id>]
  proposed_at: "<YYYY-MM-DD>"
```

## A custom flow

`.cadence/flows/custom/<flow-id>.yaml`:

```yaml
id: <flow-id>
title: <Title>
purpose: <one sentence>
status: proposed                 # proposed | active | retired
steps:                           # in order; actor is a core or custom role id
  - {id: <step-id>, title: <Step title>, actor: <role id>}
  - {id: <step-id>, title: <Step title>, actor: <role id>, gate: human}
proposal: {by: gardener, need: <...>, evidence: [<...>], proposed_at: "<YYYY-MM-DD>"}
```

## Rules

- Write `status: proposed` with the need and evidence; build the behavior document and switch to
`active` when the need is evidenced, the role is inside the authorized work and another
assistant has reviewed the document. Without that review it stays `proposed`. Report it
with how to retire it.
- A step with `gate: human` names which case of the closed list it serves; without one,
  the role that owns the step decides.
- Reuse the installed Plant's roles wherever they fit;
  add a custom agent only for work no existing role covers.
- A placement adds a step to a project's view of a flow. It never edits installed
  Plant; the flow still runs through its own skill, which loads the custom step
  through the project layer.
