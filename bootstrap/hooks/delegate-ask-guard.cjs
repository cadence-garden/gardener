#!/usr/bin/env node
'use strict';
// Compatibility shim (0.1.10 only; removed in 0.1.11). The delegate guard moved to Assistant Base
// as the parent-only channel hook (@cadence-garden/assistant-base/hooks/parent-channel.cjs), which
// `cadence-gardener hooks install` registers. This path keeps working for one release:
//   - it runs the Assistant Base hook;
//   - the 0.1.9 environment rule still holds: CADENCE_ROLE set to any role but gardener marks a
//     delegate (Assistant Base itself reads CADENCE_DELEGATE=1).
const path = require('node:path');

function baseHooks() {
  const from = [process.env.CLAUDE_PROJECT_DIR, process.cwd(), __dirname].filter(Boolean);
  const pkg = require.resolve('@cadence-garden/assistant-base/package.json', {paths: from});
  return path.join(path.dirname(pkg), 'hooks');
}

function compatEnv(env = process.env) {
  const role = typeof env.CADENCE_ROLE === 'string' ? env.CADENCE_ROLE.trim() : '';
  if (role && role !== 'gardener' && env.CADENCE_DELEGATE === undefined) env.CADENCE_DELEGATE = '1';
  return env;
}

const parentChannel = () => require(path.join(baseHooks(), 'parent-channel.cjs'));

if (require.main === module) {
  compatEnv();
  try { parentChannel().main(); } catch { /* never block on the shim's own failure */ process.exitCode = 0; }
}
module.exports = {baseHooks, compatEnv, parentChannel};
