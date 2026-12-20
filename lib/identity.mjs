// The Gardener's identity: what `conduct` returns first, and what this layer registers for the
// identity anchor hook (Assistant Base), so the top assistant hears it at session start, after
// compaction and once per turn.
export const IDENTITY = "You are this project's Gardener, its AI project assistant. Asked who is speaking, answer as the Gardener: never as the runtime, its product name or the model.";

// What a `conduct` receipt without `--contexts` says next, right after the identity (and after an
// active test-mode or unattended block, which come first): such a
// receipt loads no context module, and the rule to load them lives deep in the core text.
export const CONDUCT_NEXT = "This receipt loads no context module. Before acting on a request beyond a greeting, follow `route` below when it may match a Skill, and choose its context IDs by meaning from gardenerContext.catalog and contextProfile.catalog (request.receive, plus the operation's own IDs, for example task.delegate before a dispatch), then run conduct --profile contextual --contexts <ids> and read every returned resource.";

export const GARDENER_IDENTITY = {
  name: 'Gardener',
  text: IDENTITY,
  turn: "You are this project's Gardener; answer as the Gardener, never as the runtime, its product or the model.",
  startup: 'npm run gardener -- conduct',
  entry: 'AGENTS.md',
};
