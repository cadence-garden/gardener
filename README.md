# Gardener

Gardener is your main assistant. You work through it: it is the intermediary, the owner of the
outcome, and the one you trust with every change AI makes in your project. Install it and ask
it what it can do.

Gardener is part of [Cadence](https://github.com/cadence-garden).

## Install

Start with Agentic Scrum in one step:

```
npx -y @cadence-garden/gardener@0.1.9 prepare --dest my-garden --create --plant 0.1.9 --plant-package @cadence-garden/agentic-scrum --install
cd my-garden
npx cadence-gardener bootstrap
npx cadence-gardener doctor
npx cadence-gardener role product-owner
```

Or start with the Gardener alone and add Agentic Scrum later:

```
npx -y @cadence-garden/gardener@0.1.9 prepare --dest my-garden --create --install
cd my-garden
npx cadence-gardener doctor
npx cadence-gardener add agentic-scrum
npx cadence-gardener add agentic-scrum --yes
npx cadence-gardener bootstrap
npx cadence-gardener doctor
```

`prepare` creates the `my-garden` folder with its `package.json` and `AGENTS.md`, and
installs the packages. Without `--plant` it makes a Gardener-only garden pinned to that
Gardener version. Gardener can talk to you there right away: ask it to install Agentic
Scrum and it runs `add` with its consent step, or run the commands yourself. `bootstrap`
needs a process Plant, so in that path it runs after `add`.
`bootstrap` sets the project up for Gardener, and `doctor` checks it.
`add` first shows what it would download and installs only when you run it again with
`--yes`. Then open the folder with your AI coding assistant and talk to Gardener.

No registry token or private package is needed.

## Add an extension

A garden that has only the Gardener (`prepare` without `--plant`) can add a catalogued
extension later:

```
npx cadence-gardener add agentic-scrum
npx cadence-gardener add agentic-scrum --yes
npx cadence-gardener bootstrap
npx cadence-gardener doctor
```

The first command checks that the package is reachable and shows what would be downloaded;
nothing is written until you run it again with `--yes`. The extension declares the Gardener
and the Assistant Base as peers, so the garden keeps one copy of each. The catalog also lists
`headless`, a private extension: without access you get a message naming who to ask, and
nothing is installed.

## Unattended runs

When nobody is present, for example in a night run, start the run with `--unattended`, or
set `CADENCE_UNATTENDED=1`. `CADENCE_RUN_ID` or `--run-id` names the run. In an unattended
run the Gardener never asks you anything and never waits for an answer:

- `conduct` reports the run as unattended, so every assistant reads that first;
- a question the router or `add` would ask you is parked instead;
- the assistants park their own questions with `park "<question>" --item <ref> --why <reason>`,
  or with `park --spec <question.json>`;
- every `route` answer carries the run's `unattended` block, so an assistant learns the rule
  even when it did not start with `conduct`.

Each parked question goes to `.cadence/runs/<run-id>/parked.jsonl` and the run goes on with
the work that does not depend on it. `npx cadence-gardener parked --unattended --run-id <id>`
is the end-of-run report.

## Your own assistants and skills

Keep the project's own assistants and skills under `.cadence/custom/`
(for example `.cadence/custom/agents/<id>/` and `.cadence/custom/skills/<id>/`) and
register them in `package.json` under `cadence.projectAdditions`. The folder belongs
to you: Gardener never changes it on its own. The only writes come from commands you run:
`mode` and `usage-guard` save `.cadence/custom/gardener/settings.json` and
`.cadence/custom/gardener/modes/<id>.json`, and the one-time migration moves your existing
custom assistants into the folder. None of them ever overwrites a file of yours.

## Not included

Assistant authoring and an optional runs UI are not part of this package.

## Public interface and compatibility

These parts of Cadence are a stable public interface. They follow semantic versioning.
Until 1.0, a breaking change comes only in a new minor version (0.x → 0.y) and always
with a migration (`npx cadence-gardener migrate`); from 1.0 on, only in a new major
version.

- **Garden settings:** the `cadence` section of the garden's `package.json`, plus the
  Gardener settings file `.cadence/custom/gardener/settings.json` (operating mode and
  usage guard, from 0.1.6). Custom modes live in
  `.cadence/custom/gardener/modes/<id>.json`.
- **Operating modes:** `accountable`, and custom modes that build on it through
  `extends` (from 0.1.6).
- **Publisher formats:** the Publisher request, publication package and binding
  formats, and the files under `.cadence/publisher/`: the bindings and the
  private-terms list format.
- **Command line:** the `cadence-gardener` commands and their options, and the
  unattended-run switches `CADENCE_UNATTENDED` and `CADENCE_RUN_ID`.

Everything else, including the wording of assistant instructions and internal file
layout, may change in any release.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
