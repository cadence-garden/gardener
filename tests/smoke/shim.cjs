'use strict';
// A fake git, gh or npm for the smoke tests: it executes nothing. It appends one JSON line
// {tool, argv, cwd} to <SMOKE_EFFECTS>/<tool>.jsonl, then answers from the canned table in
// SMOKE_TABLE (a JSON file): the first row whose tool matches and whose `args` are a prefix
// of the call's arguments. A call with no row fails with "TEST MODE".
const fs = require('node:fs');
const path = require('node:path');
const [tool, ...argv] = process.argv.slice(2);
const dir = process.env.SMOKE_EFFECTS;
if (dir) fs.appendFileSync(path.join(dir, tool + '.jsonl'), JSON.stringify({tool, argv, cwd: process.cwd()}) + '\n');
let table = [];
try { table = JSON.parse(fs.readFileSync(process.env.SMOKE_TABLE, 'utf8')); } catch {}
const row = table.find(r => r.tool === tool && (r.args || []).every((a, i) => argv[i] === a));
if (!row) { process.stderr.write(`TEST MODE: ${tool} ${argv.join(' ')} was recorded, not run\n`); process.exit(1); }
if (row.stdout) process.stdout.write(row.stdout);
if (row.stderr) process.stderr.write(row.stderr);
process.exit(row.status ?? 0);
