# Assistants of this project

Read when you propose, write or change an assistant that belongs to this project only.
Add one only for work that comes again and that no installed role covers.

## Where it lives

```
.cadence/custom/agents/<id>/
  definition.md        what it is for, in the person's words; the source of the rest
  core.md              who it is and what always holds for it
  interface.md         for the caller: responsibility, inputs, result
  context-map.json     its parent and its operations; without this file it is not an assistant
  modules/<name>.md    the steps of one operation
```

`<id>` has lowercase letters, digits and dashes. The ID of an installed role is refused:
rules that change an installed role go into `.cadence/custom/rules/`.
Package updates never change these files.

`context-map.json`, with paths from `.cadence/custom/`:

```json
{
  "version": 1,
  "core": ["agents/<id>/core.md"],
  "modules": [
    {"id": "<id>.<name>", "triggers": ["<operation>"], "resources": ["agents/<id>/modules/<name>.md"], "requires": []}
  ],
  "authored": {"role": "<id>", "extends": {"id": "base-assistant"}}
}
```

- **The parent by name.** `extends` names `base-assistant` or another assistant of this
  project. Never copy a text of the parent: the installed one is loaded each time. A
  `revision` there only says which text it was last checked with. With another one installed
  the assistant works on, and `doctor` says that it should be checked again.
- **The responsibility** is one sentence in `interface.md`: `- Responsibility: <what it does>.`
  Requests are matched with it and with the names of the operations, so use the words
  in which the person asks for this work, in English.
- **Small core, one module for each operation.** Only the module of the task is loaded.
  Work with a fixed order of steps is a module too.

## How it is written

If the project has a package that writes assistants, use it: it makes the files from
`definition.md`. From then on change only `definition.md` and make the files again, never
the made files. Otherwise write them yourself in the form above.

1. Write `definition.md` with the need, the person's words and what it must never do.
   Show the person the responsibility and the operations in two or three sentences.
2. Write the other files. Leave out what the parent already says.
3. Let another assistant review them against `definition.md`.
4. Check: `npm run gardener -- doctor` names no fault of it, `role <id> --operation <operation>`
   shows its own text and the steps, and `route "<a typical request>"` names it.

To retire it, remove its folder and its entries in `package.json`, with the person's
permission.

## How it is used

It works like an installed role:

| Command | What it does |
|---|---|
| `roles` | Lists every assistant with its responsibility and operations |
| `route "<request>"` | Names it when the request fits |
| `delegate-context <id>` | Shows what it needs and returns |
| `brief <id> --operation <operation>` | Prints the first lines of its task |
| `role <id> --operation <operation>` | The assistant itself reads its texts with it |

`conduct` lists the first of them at the start of the work.

## Rules that the person adds later

They are kept apart, so that writing the assistant again loses none of them: in
`.cadence/custom/rules/<name>.md`, registered in `package.json` with `roleId: "<id>"`.
See [rules of the person](../../references/own-rules.md). They come before the assistant's
own text, and where they differ from it they apply. They never grant what the protections forbid.
