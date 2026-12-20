import {runBy, runnable} from './registry.mjs';

// Picks the best skill for a plain-language request, with reasons. It ranks; the gardener decides.
// Meta requests (setup, UI, help) belong to the gardener itself. Work requests are scored against each
// routable skill's name (strong signal) and description (weak signal), after expanding common synonyms.
// Every result says who runs the chosen flow: `owner` is the owning role, `run_by` is "gardener" or "assistant".

const STOP = new Set('a an the to for of on in at with and or me my our us we i you it this that these those please can could would should let lets let\'s do run get some one is are be by from into about up out via as'.split(' '));
// Work-item nouns say what to act on, not what to do: they count only a little, even in a skill name.
const OBJECTS = new Set(['story', 'issue', 'bug', 'chore', 'epic', 'backlog', 'ticket', 'task', 'item']);
// A skill named for one work-item type is penalized when the request names no type, and never fits a request
// that names only another type.
const TYPED = new Set(['spike', 'epic', 'bug', 'chore']);
// Words that point at material (a link, "here", "described") say where to look, not what to do: they never score.
const GENERIC = new Set(['link', 'url', 'here', 'there', 'where', 'described', 'describe', 'describing', 'attached', 'below', 'above', 'see', 'look', 'need', 'want', 'thing', 'something', 'stuff']);
// Reporting verbs turn a mentioned bug into the intent: filing that bug. Weak verbs count only for a new
// bug ("open a bug", not "open bug 123" or "raise the priority of the login bug"); a request that names
// existing items never files a new one.
const REPORT = new Set(['file', 'report', 'submit']);
const REPORT_WEAK = new Set(['open', 'log', 'raise', 'create', 'record', 'register']);
// Questions about the project are answered from its documentation, not by running a skill.
const QUESTION = /^(how|what|why|where|who|when|which|explain|tell me|is there|are there|does|do we|should)\b/;

// Words people use -> words skill names and descriptions use.
const SYNONYMS = {
  refine: ['refinement', 'estimate'], groom: ['refinement'], grooming: ['refinement'], estimate: ['refinement', 'estimate'], estimation: ['refinement', 'estimate'],
  ship: ['ship', 'implementation', 'pr'], implement: ['ship', 'implementation'], develop: ['ship', 'implementation'], code: ['ship', 'implementation'], build: ['ship', 'implementation'],
  deliver: ['ship', 'delivery'], fix: ['ship', 'implementation'], pr: ['ship', 'pr'], pull: ['pr'],
  breakdown: ['breakdown', 'technical'], break: ['breakdown'], decompose: ['breakdown'], tasks: ['breakdown'],
  spike: ['spike'], investigate: ['spike', 'refinement', 'investigate'], investigation: ['spike', 'refinement', 'investigate'], research: ['spike', 'research'], poc: ['spike', 'poc'], prototype: ['poc'],
  promote: ['promote', 'approved'], approved: ['promote', 'approved'],
  meeting: ['meeting'], notes: ['notes', 'meeting'], transcript: ['transcript', 'notes'], minutes: ['notes', 'meeting'], recap: ['notes'],
  prepare: ['prepare', 'agenda'], prep: ['prepare', 'agenda'], agenda: ['agenda', 'prepare'],
  design: ['design'], make: ['propose'], create: ['propose'], propose: ['propose'], proposal: ['propose'], new: ['propose'], mockup: ['design'], wireframe: ['design'], page: ['design', 'page'], revise: ['revise', 'revision'], revision: ['revise', 'revision'],
  docs: ['docs', 'documentation'], documentation: ['docs', 'documentation'], readme: ['docs'],
  test: ['test'], trace: ['trace', 'test'],
  review: ['review', 'peer'], reviewer: ['review', 'peer'], peer: ['peer', 'review'],
  defect: ['bug'], broken: ['bug'], regression: ['bug', 'regression'], crash: ['bug'], crashed: ['bug'], crashing: ['bug'], glitch: ['bug'],
  request: ['request'], assistant: ['assistant'],
  // Issues that "need attention" carry the gate label; going through them is the Q/A session.
  attention: ['attention', 'question'], flagged: ['attention', 'question'],
  story: ['story', 'issue'], issue: ['issue'], ticket: ['issue'], bug: ['bug', 'issue'], bugs: ['bug', 'issue'], chore: ['chore', 'issue'], epic: ['epic', 'issue'], backlog: ['backlog'],
};

const META = [
  {action: 'create-garden', why: 'creating or adopting a garden workspace belongs to Gardener setup', words: [], phrases: ['/create-garden','create-garden','create a garden','create garden','set up a garden','make a garden']},
  // "Plant" is also the product's name, so only the command or a setup verb means setup.
  // Proposing new work for the team comes before setup words: "can our setup take that over" is a proposal.
  {action: 'propose', why: 'shaping the team (a custom agent or flow) for recurring project work', words: ['propose', 'automate', 'automation'], phrases: ['take that over', 'take this over', 'take over', 'do this for us', 'help with this every']},
  // "Setup" is often a noun ("our setup"); only the command, a setup verb or "set up the project" means setup.
  {action: 'plant', why: 'project setup, repair or upgrade is the gardener\'s own /plant', words: ['configure', 'onboard', 'repair', 'upgrade', 'reconcile', 'bootstrap'], phrases: ['/plant', 'get started', 'set up the', 'set up this', 'set up my', 'set up our'], starts: ['plant', 'install', 'setup', 'set up']},
  {action: 'ui', why: 'the runs UI is opened by the gardener', words: ['ui', 'dashboard', 'runs', 'trace', 'traces', 'tracing', 'timeline'], phrases: ['show the run', 'open the ui']},
  {action: 'list', why: 'listing capabilities is the gardener\'s own answer', words: ['help', 'skills', 'capabilities'], phrases: ['what can you do', 'what do you do', 'list skills']},
];

// Backlog item references: "#123", "issue 123", "issues 5 and 6", "ABC-123", an item link, or a
// message that is only numbers. Counts, ports, times, ranks and years are not items.
const ITEM_NOUNS = 'issue|bug|story|stories|ticket|item|task|chore|epic|spike|feature';
const ITEM_URL = /https?:\/\/\S+?\/(?:issues?|pull|items?|browse|tickets?|pulses|work_?items?(?:\/edit)?|_workitems\/edit)\/([A-Za-z][A-Za-z0-9]*-\d+|\d+)\b\S*/gi;
const UNIT_AFTER = /^\s*(?:ms|s|sec|secs|seconds?|minutes?|mins?|hours?|h|days?|px|%|kb|mb|gb|users?|people|items|times|errors?|requests?|rows?|records?)\b/i;
const NOT_KEYS = /^(?:UTF|ISO|HTTP|HTTPS|SHA|MD|TLS|SSL|RFC|ES|IPV|COVID|WCAG|IEC|ECMA|ANSI|X)$/;
// Where a reference sits decides what it means: after "see", "reported in", "context in" or "this
// report/thread/ticket" it is evidence (a source), otherwise it is an item to work on (a target).
const SOURCE_BEFORE = /(?:\bsee|\breported (?:in|on|at|by)|\bdescribed (?:in|at|on)|\bcontext(?: is)? (?:in|at)|\b(?:this|the|that|original) (?:report|thread|ticket|message|conversation|discussion))\b[^#\d\n]{0,25}$/i;
// "from", "per", "via", "based on" and "source" mark only a link or ticket key as evidence: "remove the label
// from #123" and "ship the fix per #123" still name the item to work on.
const SOURCE_BEFORE_LINK = /(?:\bfrom|\bper|\bvia|\bbased on|\bsource)\b[^#\d\n]{0,25}$/i;

// Qualified identity: host and repository/project for links, the key or bare number for shorthand.
// Shorthand is never guessed into a repository, so "#12" and ".../app/issues/12" stay separate.
function urlIdentity(url, id) {
  try {
    const u = new URL(url), parts = u.pathname.split('/').filter(Boolean);
    const at = parts.findIndex(p => /^(issues?|pull|items?|browse|tickets?|pulses|work_?items?|_workitems)$/i.test(p));
    const scope = parts.slice(0, at < 0 ? parts.length : at).join('/');
    return `${u.host.toLowerCase()}/${scope}#${id}`;
  } catch { return url; }
}

function findRefs(request) {
  const text = String(request || ''), refs = [], seen = new Set();
  const add = (at, number, extra = {}) => {
    const id = extra.item || (extra.key ? `key:${extra.key}` : `#${number}`);
    if (!seen.has(id)) { seen.add(id); refs.push({number, ...extra, at}); }
  };
  for (const m of text.matchAll(ITEM_URL)) {
    const key = /-/.test(m[1]) ? m[1].toUpperCase() : null, url = m[0];
    add(m.index, Number(m[1].replace(/^.*-/, '')), {...(key ? {key} : {}), url, item: urlIdentity(url, key || m[1])});
  }
  // Links are blanked to the same length so positions still match the original text.
  const rest = text.replace(/https?:\/\/\S+/g, x => ' '.repeat(x.length));
  // Keyed items (ABC-123), not words with digits such as "utf-8" or "es2022".
  for (const m of rest.matchAll(/\b([A-Z][A-Z0-9]{1,9})-(\d{1,7})\b/g)) if (!NOT_KEYS.test(m[1])) add(m.index, Number(m[2]), {key: `${m[1]}-${m[2]}`});
  // "#123", but not "#1 priority".
  for (const m of rest.matchAll(/#(\d{1,7})\b(?!\s*(?:priority|place|rank|spot)\b)/gi)) add(m.index, Number(m[1]));
  // An item noun and the numbers after it: "issue 42", "issues 5 and 6", "story 12, 13 and 14".
  for (const m of rest.matchAll(new RegExp(`\\b(?:${ITEM_NOUNS})s?\\s+#?(\\d{1,7}(?:\\s*(?:,|and|or|&)\\s*#?\\d{1,7})*)`, 'gi'))) for (const n of m[1].match(/\d+/g)) add(m.index, Number(n));
  // A message that is only references.
  if (/^[\s#\d,;.&]+$/.test(rest) && /\d/.test(rest)) for (const m of rest.matchAll(/\d{1,7}/g)) add(m.index, Number(m[0]));
  // In a short message, a bare number of four or more digits that is not a year, a port, a time or a count.
  else if (rest.trim().split(/\s+/).length <= 12) {
    for (const m of rest.matchAll(/(?<![\w.\/:#-])(\d{4,7})(?![\w.\/:-])/g)) {
      const n = Number(m[1]), after = rest.slice(m.index + m[0].length);
      if ((n < 1900 || n > 2099) && !UNIT_AFTER.test(after)) add(m.index, n);
    }
  }
  return refs.sort((a, b) => a.at - b.at);
}

const strip = ({at, ...ref}) => ref;
export function issueRefs(request) { return findRefs(request).map(strip); }

// Sources and targets. Under a request to file a new bug, a link or ticket key is the report itself.
export function classifyRefs(request, filing = false) {
  const text = String(request || ''), sources = [], targets = [];
  const weak = [];
  for (const ref of findRefs(request)) {
    const before = text.slice(Math.max(0, ref.at - 60), ref.at).split(/[.;!?\n]/).pop();
    const linked = Boolean(ref.url || ref.key);
    if (SOURCE_BEFORE.test(before) || (filing && linked)) sources.push(strip(ref));
    else if (linked && SOURCE_BEFORE_LINK.test(before)) weak.push(strip(ref));
    else targets.push(strip(ref));
  }
  // A link after "from"/"based on" is evidence only beside another item to work on: "fix the bug from SUP-12" targets SUP-12.
  (targets.length ? sources : targets).push(...weak);
  return {sources, targets};
}

export function words(text) {
  return String(text || '').toLowerCase().replace(/\b(?:https?:\/\/|www\.)\S+/g, ' ').replace(/[^a-z0-9#\s-]/g, ' ').split(/[\s-]+/)
    .filter(w => w && !STOP.has(w) && !/^#?\d+$/.test(w))
    .map(w => w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
}
// A request about a bug investigates that bug: "investigate" then does not point at Spike or refinement flows.
const INVESTIGATE = new Set(['investigate', 'investigation']);
function expand(list, typed = new Set()) {
  const out = new Set();
  for (const w of list) { out.add(w); if (INVESTIGATE.has(w) && typed.has('bug') && !typed.has('spike')) continue; for (const s of SYNONYMS[w] || []) out.add(s); }
  return out;
}

// Who runs a skill, and the definition its runner follows.
function runner(s) { return {path: s.path ?? null, owner: s.owner ?? null, run_by: s.run_by ?? runBy(s.owner), ...(s.task_context ? {task_context: s.task_context} : {})}; }

// Intent words score like a skill-name verb even when they are work-item nouns ("file a bug").
// `typed` holds the work-item types the request itself names; a flow made only for another type never fits.
function scoreSkills(concepts, skills, intent = new Set(), typed = new Set()) {
  return skills.filter(s => s.routable).filter(s => {
    const own = words(s.name.replace(/-/g, ' ')).filter(t => TYPED.has(t));
    return !typed.size || !own.length || own.some(t => typed.has(t));
  }).map(s => {
    const nameTokens = new Set(words(s.name.replace(/-/g, ' ')));
    const descTokens = new Set(words(s.description));
    const reasons = [], seen = new Set();
    // The one word of an assistant's ID ("tester") is often an ordinary word of the request.
    const plain = s.entry === 'custom' && nameTokens.size < 2;
    let score = 0;
    for (const c of concepts) {
      if (nameTokens.has(c) && !seen.has(c)) { const w = plain || OBJECTS.has(c) && !intent.has(c) ? 1 : 3; score += w; seen.add(c); reasons.push(`name has "${c}"`); }
    }
    for (const c of concepts) {
      if (!seen.has(c) && (!OBJECTS.has(c) || intent.has(c)) && descTokens.has(c)) { const w = intent.has(c) ? 2 : 1; score += w; seen.add(c); reasons.push(`description mentions "${c}"`); }
    }
    for (const t of nameTokens) if (TYPED.has(t) && !concepts.has(t)) { score -= 2; reasons.push(`is for ${t}s, which the request does not mention`); }
    return {skill: s.name, source: s.source, ...runner(s), score, reasons};
  }).filter(c => c.score > 0).sort((a, b) => b.score - a.score || a.skill.localeCompare(b.skill));
}

// A plain outside write ("create a GitHub issue about X", "post a comment on the PR") is a request for
// the sole writer, not a question to the person. It is recognised only when the whole request is that
// write: the object ends it, or a tracker target or the text to write follows. Everything else stays
// with the Gardener: work in the project's files ("an issue template"), drafts, a second request, a
// new pull request (shipping work), merging and releasing. A deletion says that it cannot be undone.
const LEAD = String.raw`^(?:(?:please|can you|could you|now)\s+)*`;
const ARTICLE = String.raw`(?:(?:an?|the|this|that|all|our|new|github|gitlab|jira)\s+)*`;
const PLACE = String.raw`(?:issue|ticket|discussion|milestone|pull request|pr|backlog|board|repo|repository|github|gitlab|jira)s?\b(?:\s+#?\d+)?`;
const WRITE_START = new RegExp(LEAD + String.raw`(create|open|post|publish|add|update|edit|close|reopen|submit|send|delete|remove)\s+(${ARTICLE})(issue|ticket|comment|label|milestone|discussion|pull request|pr)s?\b`);
const COMMENT_ON = new RegExp(LEAD + String.raw`(?:comment|reply)\s+(?:on|to)\s+${ARTICLE}(?:comment|${PLACE})`);
const TARGET = new RegExp(String.raw`^\s+(?:to|on|in|for|from)\s+${ARTICLE}${PLACE}`);
const TEXT = /^(?:\s*[:"]|\s+(?:about|saying|that says|titled|with the (?:text|title))\b)/;
const NOT_ONLY = /\b(?:draft|do not|don't|without)\b|\b(?:and|then)\s+(?:then\s+|also\s+)?(?:create|open|post|publish|add|write|update|edit|close|reopen|submit|send|set|remove|delete|merge|release|deploy|ship|implement|fix|build|run|test|review|tell|show|read|check|explain|summari[sz]e|give)\b/;
const FINAL = 'cannot be undone: it needs the permission of the user that covers exactly these items; without it, ask for it first';
// null, or {verb, object, whole, final}: the request starts as a write; whole: it is nothing else;
// final: it cannot be undone.
function writeRequest(request) {
  const text = String(request || '').toLowerCase().trim().replace(/[.!]+$/, ''), on = text.match(COMMENT_ON), m = on || text.match(WRITE_START);
  if (!m) return null;
  const verb = on ? 'comment' : m[1], object = on ? 'comment' : m[3].replace('pull request', 'pr');
  const rest = text.slice(m[0].length), target = rest.match(TARGET), after = target ? rest.slice(target[0].length) : rest;
  const said = !NOT_ONLY.test(text) && (!after || TEXT.test(after));
  const clear = on || (object === 'pr' ? ['close', 'reopen'].includes(verb)
    : object === 'comment' ? Boolean(target) || ['post', 'publish', 'send'].includes(verb) // a comment may also be in code
    : object === 'label' ? Boolean(target) // and a label on a button
    : verb !== 'open' || !/\b(?:the|this|that)\b/.test(m[2])); // "open the ticket" may mean: read it
  return {verb, object, whole: Boolean(said && clear), final: ['delete', 'remove'].includes(verb) && object !== 'label'};
}

// The gardener's own answers (setup, UI, lists, questions, proposals, customization) are run by the gardener.
const GARDENER = {owner: 'gardener', run_by: 'gardener'};
const NOBODY = {owner: null, run_by: null};

// A review request reviews someone else's change: it never reaches a Flow that ships or implements one.
const REVIEW_WORDS = new Set(['review', 'reviewer', 'reviewing', 'reviewed']);
const SHIPPING = new Set(['ship', 'implement', 'implementation']);
export const reviewIntent = request => words(request).some(w => REVIEW_WORDS.has(w));
const ships = name => words(name.replace(/-/g, ' ')).some(t => SHIPPING.has(t));

const BUG_WORDS = new Set(['bug', 'bugs', 'defect', 'broken', 'regression', 'crash', 'crashed', 'crashing', 'glitch']);
// A request to file a new bug: a reporting verb with a bug, or a weak verb ("open", "log") with a new bug.
export function filingIntent(request) {
  const text = String(request || '').toLowerCase(), asked = words(request);
  if (/\bvalidation-backlog-bug-file\b/.test(text)) return true;
  if (!asked.some(w => BUG_WORDS.has(w))) return false;
  const freshBug = /\b(?:a|an|new)\s+(?:new\s+)?(?:bug|defect|regression|crash|glitch)\b/.test(text);
  return asked.some(w => REPORT.has(w)) || (freshBug && asked.some(w => REPORT_WEAK.has(w)));
}

// A request to add a catalogued extension ("install agentic scrum", "add Scrum"): the
// extension it names, or null. Used where the garden has no process Plant yet; the add
// itself shows what it would download and installs only after the owner's yes.
const ADD_VERBS = /\b(?:install|add|set ?up|get|enable)\b/;
export function extensionIntent(request, extensions = []) {
  const text = String(request || '').toLowerCase();
  if (!ADD_VERBS.test(text)) return null;
  const named = e => [e.id, e.id.replace(/-/g, ' '), String(e.package || '').toLowerCase()].some(n => n && text.includes(n))
    || new RegExp(`\\b${e.id.split('-').pop()}\\b`).test(text);
  const hits = extensions.filter(named);
  return hits.length === 1 ? hits[0] : null;
}

// Whether a Skill matches more than half of the words that say what the request is about. Those stand
// before the details: "merge the pull request", not "for the login page that Anna opened yesterday".
const DETAILS = /\b(?:for|from|that|which|who|once|when|after|before|until|because|about|with|into|to|in|on|by|so|as|if)\b/i;
function covers(request, skill) {
  const said = text => [...new Set(words(text).filter(w => !GENERIC.has(w)))], main = said(String(request).split(DETAILS)[0]);
  const own = main.length ? main : said(request), known = new Set([...words(skill.name.replace(/-/g, ' ')), ...words(skill.description)]);
  return own.filter(w => [...expand([w])].some(c => known.has(c))).length * 2 > own.length;
}

export function route(request, skills) {
  // A Skill that gets the request in a garden without assistants of the project keeps it here too, unless
  // the request names one of them, or the Skill shares only a word of it ("plan a family trip").
  if (skills.some(s => s.entry === 'custom') && !skills.some(s => s.entry === 'custom' && s.routable && askedFor(String(request || '').toLowerCase(), s.name))) {
    const without = route(request, skills.filter(s => s.entry !== 'custom'));
    const skill = skills.find(s => s.entry !== 'custom' && s.name === (without.requested || (without.action === 'run' && without.skill)));
    if (skill && (without.candidates?.[0]?.score === 100 || covers(request, skill))) return without;
  }
  const filing = filingIntent(request);
  const {sources, targets} = classifyRefs(request, filing);
  const result = routeText(request, skills, targets.length > 0 && !(filing && sources.length));
  const {task_context: selectedContext, ...unselected} = result;
  const extra = sources.length ? {sources} : {};
  const bugFile = /(^|-)bug-file$/.test(result.skill || '');
  // Filing a new bug from a report: QA files it with the report as evidence; items it also names are related.
  if (filing && sources.length) return {...result, ...extra, ...(targets.length ? {related: targets} : {})};
  if (!targets.length) return {...result, ...extra};
  // Filing words that name only existing items: one precise question instead of a guess.
  if (filing) return {...unselected, action: 'ask', skill: null, confidence: 'ambiguous', ...NOBODY, refs: targets, ...extra,
    meta: {question: `File a new bug about ${targets.map(label).join(', ')}, or work on ${targets.length > 1 ? 'those items' : 'that item'} itself?`}};
  // A request that names backlog items is an issue intake, with or without a flow in its words: the
  // items' own state decides. A flow the words ask for is `requested`; when the state does not meet
  // its entry, the intake says so and routes nowhere. The closest candidate is only a hint.
  // Filing creates a new item, so it never applies to named items.
  const custom = id => skills.some(s => s.name === id && s.entry === 'custom');
  // An assistant of the project that the words ask for gets the items with its task.
  if (result.action === 'run' && custom(result.skill)) return {...result, refs: targets, ...extra};
  if (['run', 'none', 'ask', 'planned', 'publish'].includes(result.action) || bugFile) {
    const requested = result.action === 'run' && !bugFile ? result.skill : null;
    const hint = result.skill || result.candidates?.find(c => !custom(c.skill))?.skill || null;
    return {...unselected, action: 'issue', skill: null, confidence: 'from-item-state', ...GARDENER, refs: targets, hint, ...(requested ? {requested} : {}), ...extra,
      meta: {why: requested
        ? `read the items first: ${requested} runs only on an item whose state meets its entry; otherwise say what the state is and route nowhere`
        : 'read the items and choose the flow their state calls for; the hint is the closest match to the words'}};
  }
  return {...result, refs: targets, ...extra};
}
const label = ref => ref.key || (ref.url ? ref.item : `#${ref.number}`);

// An assistant of the project may have an ordinary word as its ID ("tester"), so that word alone does
// not name it: an ID of several words does ("travel-planner", "the travel planner"), and so does
// "ask the tester", "/tester" or "tester assistant".
const askedFor = (text, id) => {
  const at = text.replace(/[^a-z0-9/@-]+/g, ' ');
  if (id.includes('-') && [id, id.replace(/-/g, ' ')].some(name => ` ${at} `.includes(` ${name} `))) return true;
  return new RegExp(`(?:^| )(?:[/@]${id}|(?:ask|tell|have|let|assistant|agent) (?:(?:my|our|the) )?${id}|${id} (?:assistant|agent))(?: |$)`).test(at);
};

function routeText(request, skills, namesItems = false) {
  const text = String(request || '').toLowerCase();
  const asked = words(request);
  // An explicit skill name or slash command always wins.
  const named = skills.find(s => s.routable && s.entry !== 'custom' && (text.includes('/' + s.name) || text.includes(s.name)))
    || skills.find(s => s.routable && s.entry === 'custom' && askedFor(text, s.name));
  if (named) return {action: 'run', skill: named.name, confidence: 'confident', ...runner(named), candidates: [{skill: named.name, ...runner(named), score: 100, reasons: ['named explicitly']}], meta: null};
  // Words are compared in English; a single shared word ("PR") in another language proves nothing.
  if (/[^\P{L}\p{Script=Latin}]/u.test(text)) return {action: 'none', skill: null, confidence: 'none', ...NOBODY, candidates: [], meta: {why: 'route reads English: run it again with the request in English'}};
  for (const m of META) {
    const hit = m.phrases.find(p => text.includes(p)) || m.words.find(w => asked.includes(w)) || (m.starts || []).find(w => text.trim().startsWith(w));
    if (hit && !(m.action === 'ui' && asked.length > 3 && hit === 'trace')) return {action: m.action, skill: null, confidence: 'confident', ...GARDENER, candidates: [], meta: {matched: hit, why: m.why}};
  }
  // Changing how a skill, agent or flow behaves for this project is customization, not a run.
  const CUSTOMIZE = ['change', 'customize', 'customise', 'modify', 'edit', 'adjust', 'tweak'], TARGETS = ['skill', 'flow', 'agent', 'assistant', 'process', 'rule', 'step', 'template', 'behavior', 'behaviour'];
  // Types named in the request's own words ("investigate the login bug" names a bug, not a Spike). words()
  // already singularizes longer plurals; "bugs" is in BUG_WORDS.
  const typed = new Set(asked.flatMap(w => TYPED.has(w) ? [w] : BUG_WORDS.has(w) ? ['bug'] : []));
  const concepts = expand(asked.filter(w => !GENERIC.has(w)), typed);
  // A bug plus a reporting verb ("file it", "report this defect") is a request to file that bug.
  const intent = new Set();
  const freshBug = /\b(?:a|an|new)\s+(?:new\s+)?(?:bug|defect|regression|crash|glitch)\b/.test(text);
  const reporting = asked.some(w => REPORT.has(w)) || (freshBug && asked.some(w => REPORT_WEAK.has(w)));
  if (concepts.has('bug') && reporting && !namesItems) for (const c of ['bug', 'file', 'report']) { intent.add(c); concepts.add(c); }
  if (asked.some(w => CUSTOMIZE.includes(w)) && asked.some(w => TARGETS.includes(w))) {
    const ranked = scoreSkills(concepts, skills, intent, typed);
    return {action: 'customize', skill: ranked[0]?.skill || null, confidence: ranked[0] ? 'confident' : 'none', ...GARDENER, candidates: ranked.slice(0, 3), meta: {why: 'changing behavior for this project goes into the project layer and preferences, never installed Plant'}};
  }
  const reviewing = asked.some(w => REVIEW_WORDS.has(w));
  // In "create an issue ..." the verb names no Skill: "agent-create" also creates.
  const write = reporting ? null : writeRequest(request);
  const nameHas = (skill, w) => words(skill.replace(/-/g, ' ')).includes(w), madeFor = skill => nameHas(skill, write.verb) && nameHas(skill, write.object);
  const byVerbOnly = c => write && nameHas(c.skill, write.verb) && !nameHas(c.skill, write.object) && c.score - 3 < 3;
  const scored = scoreSkills(concepts, skills, intent, typed).filter(c => !(reviewing && ships(c.skill)) && !byVerbOnly(c));
  // A request that fits a planned flow better than any runnable one is about that flow: say it is planned.
  const planned = scoreSkills(concepts, skills.filter(sk => !sk.routable && sk.status && !runnable(sk.status)).map(sk => ({...sk, routable: true})), intent, typed)[0];
  if (planned && planned.score >= 3 && planned.score > (scored[0]?.score || 0)) return {action: 'planned', skill: planned.skill, confidence: 'confident', ...NOBODY, candidates: scored.slice(0, 3), meta: {why: `${planned.skill} is ${skills.find(sk => sk.name === planned.skill).status}, not runnable yet`}};
  const [top, second] = scored;
  const confident = Boolean(top) && top.score >= 3 && (!second || top.score - second.score >= 2);
  if (QUESTION.test(text.trim())) return {action: 'answer', skill: null, confidence: 'confident', ...GARDENER, candidates: scored.slice(0, 3), meta: {why: 'a question about the project is answered from its documentation, decisions and history, with sources'}};
  // A review with no review Flow that fits is a question, never a guess at another Flow.
  if (reviewing && !(top && top.score >= 3)) return {action: 'ask', skill: null, confidence: 'ambiguous', ...NOBODY, candidates: scored.slice(0, 3),
    meta: {question: 'No installed review Flow fits this request. Which review do you want, and on which pull request?', why: 'a review request never goes to a Flow that ships or implements'}};
  if (write?.whole && !scored.some(c => madeFor(c.skill))) return {action: 'publish', skill: null, confidence: 'confident', owner: 'publisher', run_by: 'assistant', candidates: [], ...(write.final ? {irreversible: FINAL} : {}),
    meta: {why: 'an outside write goes to Publisher: send it the exact text and the target. Work out what is missing from the project first'}};
  if (!top) return {action: 'none', skill: null, confidence: 'none', ...NOBODY, candidates: [], meta: {why: 'no Skill matches these words. Do the work yourself or delegate it; this is not a question for the user'}};
  // An ambiguous result names no runner; each candidate carries its own owner and run_by for the user's choice.
  return {action: confident ? 'run' : 'ask', skill: confident ? top.skill : null, confidence: confident ? 'confident' : 'ambiguous', ...(confident ? runner(top) : NOBODY), candidates: scored.slice(0, 3), meta: confident ? null : {why: 'several Skills are possible or the match is weak: choose by their descriptions, or do the work yourself; this is not a question for the user'}};
}
