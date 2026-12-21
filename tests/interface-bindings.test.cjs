'use strict';
// A text in a package cannot know what a project has set up. The interface of a role
// says where to look; it claims nothing about the project.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const agents = path.resolve(__dirname, '..', 'agents');
for (const role of fs.readdirSync(agents).filter(r => fs.existsSync(path.join(agents, r, 'interface.md')))) test(`the interface of ${role} says where to look and claims nothing about a project`, () => {
  const text = fs.readFileSync(path.join(agents, role, 'interface.md'), 'utf8');
  assert.doesNotMatch(text, /Unresolved runtime bindings|not bound|is not set|(budget|attempts) unresolved/);
  assert.match(text, /^- Project bindings: .*never report a route as missing untried.*no helper is started; your own work within the request goes on/m);
  assert.match(text, /^- Known gaps of this definition: \S/m);
});
