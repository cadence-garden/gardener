# Gardener

Gardener is your main assistant. You work through it: it is the intermediary, the owner of the
outcome, and the one you trust with every change AI makes in your project. Install it and ask
it what it can do.

Gardener is part of [Cadence](https://github.com/cadence-garden).

## Install

Start with Agentic Scrum in one step:

```
npx -y @cadence-garden/gardener@0.1.29 prepare --dest my-garden --create --plant 0.1.16 --plant-package @cadence-garden/agentic-scrum --install
cd my-garden
npx cadence-gardener bootstrap
npx cadence-gardener doctor
npx cadence-gardener role product-owner
```

Or start with the Gardener alone and add Agentic Scrum later:

```
npx -y @cadence-garden/gardener@0.1.29 prepare --dest my-garden --create --install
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

No registry token or private package is needed. You need Node.js 22 or later, and
Python 3.11 or later with PyYAML for the Publisher, which writes to GitHub and other
targets (macOS: `brew install python pyyaml`; Debian or Ubuntu:
`sudo apt install python3 python3-yaml`; Windows: `winget install Python.Python.3.12`,
then `py -3 -m pip install pyyaml`). `doctor` reports a missing or unfit Python as a
problem and names the install steps for your system; set `CADENCE_PYTHON` to choose an
interpreter.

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
and the Assistant Base as peers, so the garden keeps one copy of each.

A garden can list its own extensions, including private ones, in
`.cadence/custom/gardener/extensions.json`, in the same format as the Gardener's
`catalog/extensions.json`. `add` and every catalog listing use the public catalog first,
then this file. A local entry never replaces a public one: when its id or package is already
in the public catalog, the public entry is kept and the clash is reported. For a private
entry `add` checks access with your own npm login: without access you get a message naming
who to ask, and nothing is installed.

An installed extension adds its modules wherever the Gardener loads its own: `conduct`,
`role`, `interface` and `delegate-context` include an extension module when a requested
context matches it or when it extends a module that is loaded. An extension may name one of
its own commands as its doctor check (`cadence.gardenerExtension.doctor`): `doctor` runs it
from the garden root, with a 60 second limit, reports it under `extensions`, and fails when
the check fails.

A host shows only the first part of a long command output. The answers an assistant reads
(`conduct`, `role`, `interface`, `delegate-context`, `context`, `helper`, `skills` and
`conduct --catalog`) therefore stay below 24,000 characters, with the texts before the module
index. `role` and `conduct --contexts` print what the first step needs: the protections, then whole
operations. A variant comes with its base procedure, and a Flow with the Skill that the role carries
out in it. `by_need` names the command for the later moments once (`--text <name>`), then each name
with its moment, and `last` the command to run next, or before the work is called done. When the task
names Skills of other roles, `card_forms` gives the file of each card form, so nobody searches the
other role's texts for it; where the first answer has no room, `--text cards` has them. In the other
answers, when something does not fit, the answer starts with `INCOMPLETE`: `read_next` lists the
commands that print the rest, and `read_files` the long project files to read directly. When the
texts change in between, the next command says so and names the command to start again with.
`CADENCE_OUTPUT_LIMIT` lowers the limit for a host that shows less (6,000 at the least); a lower
`BASH_MAX_OUTPUT_LENGTH` is followed. A program that reads an answer adds `--full` and gets it whole.

A role may name the only roles that call it (`callers` in its catalog entry). `role`,
`interface`, `delegate-context` and `delegate-task` then refuse any other caller and name the
role to hand the work to. The caller passes `--caller <role>`, which is accepted as declared,
not verified. A ticket is checked by the role it really goes to: any spelling of the name, or the
owner of the document, resource or path it names. Where the hook config names the sole writer,
this check reads it as the sole-writer hook does: the writer passes, another session is refused
with the flag too, and an active waiver switches the question off. This stops a wrong handoff made in good faith. It is not a security boundary.

`route "<request>"` names the Skill for a request. A request that is nothing but a plain tracker
write, such as "create an issue about X" or "post a comment on the PR", gets `publish`: it goes to
Publisher. A deletion also says that it cannot be undone and needs your permission. Work in the
project's files, drafts, merges and releases never get it. `route` reads English, so the Gardener
translates a request in another language. It settles an `ask` or `none` itself first and asks you only
for what only you know.

When a request needs a capability that no installed role or extension serves, `conduct`
lists the context under `unavailable` with the reason. The Gardener then tells you that the
capability is not installed; it never hands the work to a role that is not installed.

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

## Test-mode runs

A test runner sets `CADENCE_EXECUTION_MODE=test` and names the run with `CADENCE_TEST_RUN`.
The first prompt starts with the Assistant Base test-mode envelope
(`Cadence test: run=<id> call=<id> parent=<id|root> depth=<n>` and a JSON block). In a
test-mode run the Gardener reports the chain it would run and executes nothing:

- `conduct` says so in one line right after the identity (`active_rules`); after the boundaries
  comes an `execution_mode` block (before an `unattended` block), naming the Assistant Base module `base-assistant.test-mode` to load first: its
  installed file (`resource`), or `cadence-gardener role <role id> --contexts execution.test`
  (any installed role resolves it). Only the commands that this module lists run;
- in a test the first answer of `role` and `conduct` has the whole text of that module (`test_mode`) before every other text.
  Outside a test it opens with one line (`test`) that names the command for it, because only the
  first line of a task may say that it is a test. `role <role id> --operation <operation>` takes
  `--contexts execution.test` too;
- `conduct` leaves the daily update check out, so it writes no file and asks no registry. The same holds without
  the variable when the command asks for `--contexts execution.test`;
- `delegate-task` resolves the recipient and returns `status: test-handoff` with the handoff
  entry for the trace (`to_role`, `skill_id`, `ticket`, the input field names and a
  `call_id`). It records and queues nothing; the runner decides whether to start the child;
- without a valid `CADENCE_TEST_RUN` the block says the call ends blocked: the run ID is
  never guessed.

## Questions from delegates

The Gardener owns the work it hands out. A delegate (Product Owner, Scrum Master, Senior
Developer, QA or any other) sends its questions to the Gardener as question cards, never to
you. The Gardener answers from what it holds first: the handoff it gave, then files, the
tracker and history (`question-resolve`). Only a question whose answer you alone hold reaches
you, together with every other such question in one ask. An answer that was already in the
handoff is recorded as a `handoff-not-read` finding against the delegate; `findings` lists them.

This is enforced by code, before any model turn:

- **Read first.** A delegate's question (`assignment-event` with a blocked question or a
  question card) must carry `sources_checked`, the question card's own field:
  `[{source, state: read | absent | inaccessible, finding, result?}]`, the reads it made
  before asking, with the handoff read among them. `result` is an optional extension for what
  a read showed. Without that, the question is returned unexecuted ("read the handoff and
  sources first") and nothing is recorded.
- **The handoff answers itself.** At intake the question's topic is looked up in the
  handoff's fields. On a match the answer goes straight back with its pointer, and the
  finding is recorded.
- **Repeated findings replace the session.** At the second `handoff-not-read` finding for
  the same role in one run (`CADENCE_RUN_ID`), the assignment is cancelled for replacement.
  `assignment-replace` gives the successor a curated handoff (task state, decisions,
  evidence, open questions, next step), never the predecessor's transcript. Its ticket
  carries one rule line in `intakeRule`.

**Open work and versions.** While a question to you about a result is open, a new revision of
that result waits: it is checked after your answer is recorded. Finish or cancel open jobs before
you go back to version 0.1.23. That version does not refresh the checksum in a job's record, so a
newer version would refuse a record that 0.1.23 has changed. After going back, look at your own
assistants that extend the Gardener role: where `extends.revision` in the `context-map.json` names
the role of the newer version, set it back to the one of 0.1.23.

The rounds of correction are counted only up to a number: `reworkLimit` in the ticket, or 3 when the
ticket gives no limit. A limit that stands only in words (`limit`) is not counted.

**A damaged job record** stops its own job; other jobs go on. But until it is repaired, no attention
mark in the whole project is cleared and no yellow one is set. The answer names the job in
`skippedRecords`. The way round is to move that job's file out of `.local/gardener/assignments` and
keep it elsewhere. Its name is a digest of the request ID; this prints it:

```
node -p "require('node:crypto').createHash('sha256').update('<request ID>').digest('hex').slice(0,24)+'.json'"
```

When `skippedRecords` already gives a name that ends in `.json`, that is the file.

**Delegates talk only in cards, and cannot ask you at the tool level.** Assistant Base ships
Claude Code hooks that enforce this:
- a delegate's question to the person becomes a Request card to its parent;
- a message between assistants that is not a card is redirected to the right card;
- a delegate gets its rules in front of it at every turn.

A delegate session is marked by the first line of its brief, `Cadence delegate: role=<role>
parent=<gardener>` (`delegate-task` and `assignment-replace` return it as `delegateMarker`),
or by `CADENCE_DELEGATE=1`. Your own sessions are the top assistant and can ask you as before.

## Hooks

The Gardener registers the Claude Code hooks of its own packages (Assistant Base and the
Gardener) in the garden's `.claude/settings.json`, only with your consent:

```
npx cadence-gardener hooks install          # shows exactly what it would register
npx cadence-gardener hooks install --yes    # registers it
npx cadence-gardener hooks install --host-version 2.1.336 --yes   # the version of Claude Code that you use
npx cadence-gardener hooks install --shell-form --yes             # start the hooks through a shell
npx cadence-gardener hooks status           # present, intact and current?
npx cadence-gardener hooks remove --yes
npx cadence-gardener hooks config show     # writer, waivers in force, ignored entries
```

- **How a hook starts.** From version 2.1.139 on, Claude Code can start `node` itself instead of
  through a shell, which takes about half the time. The hooks are written in this "exec form" only when
  the version is known to have it: from `--host-version`, or else from `claude --version` in the
  terminal. The app may bring a version of its own; if you use it, give its version. If both are there,
  the older one counts. Otherwise the hooks start through a shell, which works everywhere.
  `--shell-form` chooses that for good, until `--exec-form`.
- **`node` on PATH.** Both forms need the program `node` on PATH, and without it **calls are not
  checked**. One entry of its own says so at every start of a session; `hooks status` and `doctor` say
  it too, and also when `node` leads to Volta, which makes each hook slower. The chosen shell form has
  no such entry.
- **Whose an entry is.** `hooks install` and `hooks remove` take out only what `hooks install` wrote: the
  entries of the installed version, in either form, and those in `.cadence/hooks/installed.json`, so
  also those of an older version. An entry that starts one of these scripts in another way stays, and
  the answer and `hooks status` name it. The settings of a folder are written once, as a whole.
  If `identity`, `configGuard` or `roleCommand` in `.cadence/hooks/config.json` has another value, the
  question and the answer show the old and the new one; the install writes the new one.
- **Before you go back to an older Gardener package,** run `hooks install --shell-form --yes`: an older
  package does not recognise the exec form.
- **Known limits.**
  - A hook that cannot start, breaks or runs out of time lets the call pass; watch for the note of a
    failed hook. The host's log of a hook that ran out of time may show the exec form.
  - On Windows without Git Bash the entry for a missing `node` may not speak. The app keeps the PATH
    of its own start, so restart it after a change of Node.js. Then look at `hooks status`.
  - An entry of your own with the same event, matcher and start as ours cannot be told apart from ours.
    An entry that stays and is named may run a check twice; take it out if you do not need it.
  - Not tried with Claude Code itself: the window of the app, the interactive terminal, `node` as a
    `.cmd` file, Volta first on PATH, entries with `if`, and events other than `PreToolUse`. Look at
    `hooks status` after the installation. If a hook does not start, use `--shell-form`.
- **Bootstrap.** `bootstrap --runtimes claude` shows the same plan. With `--yes` it registers
  the hooks; in an unattended run it parks the question.
- **Your settings.** Your own entries in `.claude/settings.json` are kept.
- **Identity.** With the hooks it registers the Gardener's identity in
  `.cadence/hooks/config.json`. Assistant Base's identity anchor then restates it at session
  start, after compaction and as one short line each turn, so the Gardener answers as the
  Gardener. Delegates get their own identity in their rules card instead.
- **A helper's role.** The same step registers, as `roleCommand`, the command that loads a role. A
  helper's rules card then names it, when the helper's role is installed. After any
  install, every helper gets the command until the next `bootstrap` has brought the list of roles up
  to date, so a new role never misses it. Your own lines under `rulesCard` are not changed; to use
  another command, set `rulesCard.roleCommand` (`false` leaves the command out).
- **Doctor.** `doctor --project .` reports each layer's hook sets under that layer, with a
  warning when one is missing, changed or registered for an older version.
- **Config is yours: approve by one word.** No assistant changes the hook config or the settings
  that register the hooks: Assistant Base's config guard denies it. An assistant proposes the
  change instead, and you approve it with one word in chat, from the phone or the desktop:
  - the assistant runs `hooks config propose <change>`; it prints one question with the
    exact change, such as `Hook change: set writer folder workspaces/publisher-sole. Approve?`;
  - the assistant asks you that question in its wrap-up box with a reply button (the Russian "da"),
    so one tap approves it, from the phone or the desktop; or as the last thing in
    its message with no other question beside it, and you answer "yes", "ok", "confirmed" or the
    Russian "da". For several changes shown together, "yes to all" approves each of them;
  - your word answers only the question right before it, and only if you typed it after the question
    was shown. To answer from another session, ask the assistant for the code of the change: with it
    ("da a3f9", "approve #a3f9", "confirmed a3f9") your word counts in any session of the garden;
  - Assistant Base applies it only if the host recorded the word as typed by you while the change
    waits: 24 hours, or the hours you set (`set ownerApproval.windowHours 48`, 1 to 168). Each
    proposal gets a new code, so an old reply never approves a later one. If the change expired,
    you are told when, and the assistant proposes it again and asks you again; a message from another session, a task or CI event, a summary or a scripted prompt
    never counts. A word that looks like an approval and is not taken is never silent: the
    assistant is told why at once and tells you. `hooks config pending` lists what waits;
    `withdraw <code>` drops a proposal;
  - while a change waits, assistants cannot type or click in Claude itself (claude.ai, claude.com
    or the Claude app); other sites and apps work as usual.
- **Your tabs stay open.** No assistant closes a browser tab or window (a tab-closing tool, a
  closing shortcut such as ctrl+w or alt+f4, or `window.close()`); it switches tabs, opens a new one
  or reuses one instead, and stops only a dev server it started itself. Ask in your own message
  ("close the tab when done", "clean up the tabs") and it may close tabs in that turn; a message
  from another session never counts. A `tabGuard.off` waiver you approve lifts it for longer.
- **Changes:**
  - `writer --dir <folder>`: the session started in that folder is the sole writer (the session
    whose outward writes pass). The host fixes a session's folder when it starts, so a restarted
    writer needs nothing from you. `hooks install` registers the hooks in the folder too, reading
    the garden's config. `writer --session <id>` pins a session id instead;
  - `waiver add soleWriter.allow --pattern <re> --expires <YYYY-MM-DD> --reason <text>` (also
    `soleWriter.off`, `ownerAskGate.off`, `ownerAskGate.ownerHeld`, `tabGuard.off`), at most 90 days ahead;
    `waiver remove <key> [--pattern <re>]`;
  - `runner <file> --expires <YYYY-MM-DD> --reason <text>`: the file may start new model sessions
    (the `claude` CLI), approved by its exact content; a changed file needs a new approval;
  - `set rulesCard.writeChannel '"the Publisher ..."'` (also `unset`) for the plain settings:
    `rulesCard`, `parentChannel`, `ticketChannel`, `soleWriter.channel`, `soleWriter.mcpServers`,
    `ownerApproval.windowHours`.
- **Your terminal still works.** `hooks config <change>` without `propose` applies it at once from
  your own terminal; assistants are denied it, and `hooks remove`.
- **Check.** `hooks config check` fails while an entry is ignored (no expiry or reason, or
  expired); `hooks status` and `doctor` report it too, with the waiting changes.
- **Log.** Each hook decision is a line in `.cadence/hooks/events.jsonl`; each config change too.
- **Plants.** A plant's own Gardener layer registers its own hooks the same way.

The 0.1.9 path `bootstrap/hooks/delegate-ask-guard.cjs` was removed in 0.1.11; the hook is
Assistant Base's parent-channel hook, registered by `hooks install`.

## Outflow guard (optional, machine-local)

A git `pre-push` hook that stops a push carrying something that must not leave. It judges only
the new commits of the push, and only in the repositories that you name. It stops what is
certainly wrong:

- **never-anywhere** terms, in each of those repositories. Secret-shaped values (GitHub, npm,
  Anthropic and AWS tokens, private keys) are always in this class.
- **not-public** terms, when the repository is public. Public means GitHub visibility through
  `gh`, cached; when the visibility is unknown, the repository counts as public. Before such a term
  passes because the repository is private, GitHub is asked again, as it may have become public.
- **Identity and trailers.** Optionally, a fixed commit identity, and no trailers.

It does not stop:
- a repository that you did not name: there the guard does not even start;
- a word that only contains a term: you see a warning line, and the push goes on;
- a commit that the server already has.

The package ships no terms. They come from your garden's `.cadence/guard/config.json`:

```json
{"repositories": ["your-org/*"], "public": ["your-org/website"],
 "terms": [{"id": "employer", "pattern": "..."}], "termsFile": null,
 "classes": {"never-anywhere": ["employer"], "not-public": [], "default": "not-public"},
 "warn": [], "warnMatches": [], "identity": "Name <mail>", "noTrailers": false,
 "passThrough": null, "allowlist": {"path/suffix": ["exact line"]}}
```

- `repositories`: GitHub names, `*` allowed. Without it the guard covers every repository of your
  user account. This needs git 2.36 or later. A push from a clone that has no remote with such a
  name, to an address typed by hand, is not covered.
- `public`: repositories known to be public, so that nobody has to ask GitHub.
- `termsFile`: one file or a list of files, relative to the garden. JSON holds the same entries as
  `terms`; YAML holds entries with `id`, `term` and `regex`. An entry may carry `allowRepos`,
  `allowIn` (path parts), and `allowFiles` with `allowExact` (exact texts in listed files).
- `warn`: ids of terms that only give a warning. `warnMatches`: patterns; a match that fits one
  only gives a warning, for example the bare folder name in an example path.
- `passThrough`: see below.

**A stop tells you how to go on.** It names the commit, `file:line` and the category, never the term,
and gives the git command that corrects it.

**Check early.** The same check runs before a commit or a hand-over, without a push:

```
npx cadence-gardener guard check --repo <clone>   # the staged change and the commits the remote lacks
```

`--base` and `--head` choose other commits, `--remote` another remote. It exits with 1 when a push would stop.

**When the guard itself fails**, or takes too long (`timeoutSeconds`, 30 for one git call), it tries once
more. Then the push waits, because a push to a public repository cannot be taken back. Only a push to
a repository that GitHub called private goes on, with a warning and a log line. The same holds when
`node` is missing.

**Your repositories' own hooks keep running.** The guard then runs the repository's own
`.git/hooks/pre-push`. `core.hooksPath` would stop the other hooks (`pre-commit`, `commit-msg` and
the rest), so each name gets a pass-through that runs the repository's own hook when there is one.
Each pass-through costs a little time at every commit. If you know which hooks your
repositories have, list them in `passThrough`, or `[]` for none; a push then names an own hook that was
left out.

The guard is off until you install it, and it asks first. It writes to git's second global file,
by default `~/.config/git/config`, because some tools rewrite `~/.gitconfig` and would drop the setting.
With `repositories`, it writes one include per remote address, and the hooks folder itself is set
in the garden's `.cadence/guard/git.config`:

```
npx cadence-gardener guard install          # shows the plan and every git setting
npx cadence-gardener guard install --yes    # copies the hooks to .cadence/guard/hooks and switches the guard on
npx cadence-gardener guard status           # what git really uses, and from which file
npx cadence-gardener guard remove --yes     # switches it off
```

After a change of `repositories`, `public` or `passThrough`, run `guard install --yes` again. If
`core.hooksPath` already points somewhere else, the guard does not replace it without
`--replace`. Git's `--no-verify` skips the guard. In a garden that set the guard up,
`cadence-gardener doctor` reports it as `active`, `outdated` or `off`, and warns when it is off.

## Your own assistants and skills

Keep the project's own assistants and skills under `.cadence/custom/`. An assistant is a
folder `.cadence/custom/agents/<id>/` with a `context-map.json`; no registration is needed.
The Gardener then knows it like an installed role: `roles` lists it, `route` names it for a
request that fits, `brief <id>` gives it work, and `role <id> --operation <operation>` loads it
with the installed Base Assistant. An ID that an installed role has is refused. The form is in
[custom-team.md](bootstrap/skills/gardener/custom-team.md). Register a skill in
`.cadence/custom/skills/<id>/` in `package.json` under `cadence.projectAdditions`. The folder belongs
to you: Gardener never changes it on its own. The only writes come from commands you run:
`mode` and `usage-guard` save `.cadence/custom/gardener/settings.json` and
`.cadence/custom/gardener/modes/<id>.json`, and the one-time migration moves your existing
custom assistants into the folder. None of them ever overwrites a file of yours.

## Your own rules for an assistant

Tell an assistant how it shall work from now on. It stores your rule under
`.cadence/custom/rules/` and registers the file in `package.json`. From then on the rule comes
at the start of that assistant, right after the protections, or with the operation or Flow or
at the moment you named. Where your rule differs from a text of a package, your rule applies; it
cannot switch off a protection. The file belongs to the project: everybody who works in it can
read it, so it holds no password and nothing private. When a registered file is missing, the
assistant says so and works with the rest. `doctor` also warns when a rule is for a role that
the garden does not have, or when its file is too long for the first answer.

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
  `.cadence/custom/gardener/modes/<id>.json`. The garden's own extension catalog is
  `.cadence/custom/gardener/extensions.json` (from 0.1.12).
- **Operating modes:** `accountable`, and custom modes that build on it through
  `extends` (from 0.1.6).
- **Publisher formats:** the Publisher request, publication package and binding
  formats, and the files under `.cadence/publisher/`: the bindings and the
  private-terms list format.
- **Command line:** the `cadence-gardener` commands and their options, and the
  unattended-run switches `CADENCE_UNATTENDED` and `CADENCE_RUN_ID`.
- **Hooks and guard files (from 0.1.10):** `.cadence/hooks/events.jsonl`,
  `.cadence/hooks/installed.json` and `.cadence/guard/config.json`.

Everything else, including the wording of assistant instructions and internal file
layout, may change in any release.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
