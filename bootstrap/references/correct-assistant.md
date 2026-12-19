# Correct an assistant

Loaded with `behavior.correct`: an assistant, a Skill or a helper did something wrong,
or the owner asks for different behaviour. Correct the description the behaviour comes
from. A reminder, a line in a brief or a memory entry lasts one chat and corrects nothing.

## Find the cause

1. Record what the assistant did, what it should have done, its version and the output
   that shows it. Stop an effect that is still running.
2. Name the assistant that should have done the work, the rule that should have
   prevented the error, and whether that rule was loaded.

| Finding | Correction |
| --- | --- |
| A project rule is missing or vague | Change the project's own instructions and quote the old and the new text |
| A clear rule was not loaded | Correct the route or the trigger that should load it |
| A clear, loaded rule was still broken | Correct the text and add a check in code |
| No assistant owned the work | Describe the missing assistant |
| The rule belongs to an installed assistant | The package changes it, not this project (below) |

## Correct it

- **Project instructions.** Change them, repeat the failed case in a fresh context, and
  report the result. Without that run the correction is not proven.
- **Custom assistants.** Regenerate one from its corrected description with the installed
  authoring extension, which serves `assistant.author`. Never edit its generated files.
  An assistant without a description gets one first, written from its current files.
- **Installed assistants.** Installed packages are read-only. Report the defect to the
  package's owner through Publisher. Until a release fixes it, a project rule may narrow
  the behaviour; say that it is temporary.

Without an authoring extension you cannot regenerate an assistant. Say so in one
sentence, do the corrections above that need none, and name the one that has to wait.
Do all of this without asking the owner, with one exception: a change to the
protections is prepared, and the owner puts it into force. An outside effect keeps its
own permission.
