// How a hook starts. "exec": the host starts `node` itself with a list of arguments, which takes about
// half the time. "shell": the host starts a shell, and the shell starts `node`; every version of the host
// can do that. The exec form is written only when the version of the host is known to have it: an older
// host starts `node` without a script, the hook fails, and the call goes on unchecked.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

export const EXEC_FROM = '2.1.139';
const HOME = '${CLAUDE_PROJECT_DIR}';

// Command and arguments of one hook. `garden` is the folder behind --garden, or null.
export const startOf = (form, script, garden = null) => form === 'exec'
  ? {command: 'node', args: [`${HOME}/${script}`, ...(garden ? ['--garden', `${HOME}/${garden}`] : [])]}
  : {command: `node "$CLAUDE_PROJECT_DIR/${script}"` + (garden ? ` --garden "$CLAUDE_PROJECT_DIR/${garden}"` : '')};
export const formOf = hook => Array.isArray(hook?.args) ? 'exec' : 'shell';
// One text for both forms, to compare them.
export const asShell = hook => [String(hook.command), ...(Array.isArray(hook.args) ? hook.args : []).map(a => /^--[\w-]+$/.test(a) ? a : `"${a}"`)].join(' ').replaceAll(HOME, '$CLAUDE_PROJECT_DIR');
// Whether a hook starts a script in this folder: as the program itself, or as the first argument that is no option.
// A script that is only handed to another one does not count. This says what a hook starts, not who wrote it.
export function startsFrom(hook, folder) {
  if (typeof hook?.command !== 'string') return false;
  const commands = [[]], inFolder = word => ('/' + String(word ?? '').replaceAll('\\', '/')).includes(`/${folder}/`);
  if (formOf(hook) === 'exec') commands[0] = [hook.command, ...hook.args.map(String)];
  else for (const [word] of hook.command.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"';&|()])+|[;&|()\n]+/g)) {
    if (/^[;&|()\n]/.test(word)) commands.push([]); else commands.at(-1).push(word.replace(/["']/g, ''));
  }
  return commands.some(words => {
    const [program, ...rest] = words.slice(Math.max(0, words.findIndex(w => !/^\w+=/.test(w))));
    return inFolder(program) || inFolder(rest.find(w => !w.startsWith('-')));
  });
}

// A value of the environment. On Windows the spelling of a name does not count (Path, COMSPEC in Git Bash), but
// a copy of `process.env` knows only the exact one.
const fromEnv = (env, name) => env[Object.keys(env).find(k => k === name || (process.platform === 'win32' && k.toUpperCase() === name.toUpperCase()))];

// The program that a bare name leads to on PATH: the first one, as the host looks it up. On Windows a file
// without an ending is no program there.
function onPath(name, env) {
  const win = process.platform === 'win32';
  for (const entry of String(fromEnv(env, 'PATH') ?? '').split(path.delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(dir)) continue;
    for (const ending of win ? ['.exe', '.cmd', '.bat'] : ['']) {
      const file = path.join(dir, name + ending);
      try { if (!fs.statSync(file).isFile()) continue; if (!win) fs.accessSync(file, fs.constants.X_OK); return file; } catch { /* not here */ }
    }
  }
  return null;
}

// What `node` leads to: ok | volta (works, two more processes for each hook) | not-a-program | missing.
export function nodeReport(env = process.env) {
  const program = onPath('node', env);
  if (!program) return {state: 'missing', program, warnings: ['The program node is not found on PATH, so no hook can start and calls are not checked. Install Node.js or repair PATH, then restart the host.']};
  if (/\.(cmd|bat)$/i.test(program)) return {state: 'not-a-program', program, warnings: [`On PATH, node leads to the script ${program}. The host cannot start it for a hook, so calls are not checked. Put the folder of the real Node.js before it, then restart the host.`]};
  let real = program; try { real = fs.realpathSync(program); } catch { /* as found */ }
  if (/(^|[\\/])\.?volta[\\/]/i.test(program) || /^volta-shim/i.test(path.basename(real))) return {state: 'volta', program, warnings: [`On PATH, node leads to Volta (${program}). The hooks work, but each one starts two more processes. Put the folder of the real Node.js before it to make them faster.`]};
  return {state: 'ok', program};
}

const parts = v => v.split('.').map(Number);
const older = (a, b) => { const [x, y] = [parts(a), parts(b)], i = x.findIndex((n, at) => n !== y[at]); return i >= 0 && x[i] < y[i]; };

// The version that `claude --version` names, or null.
function terminalVersion(env) {
  const file = onPath('claude', env);
  if (!file) return null;
  const options = {cwd: os.tmpdir(), env, encoding: 'utf8', timeout: 20000, windowsHide: true};
  const r = /\.(cmd|bat)$/i.test(file) ? spawnSync(fromEnv(env, 'ComSpec') || 'cmd.exe', ['/d', '/s', '/c', `""${file}" --version"`], {...options, windowsVerbatimArguments: true}) : spawnSync(file, ['--version'], options);
  return r.status === 0 ? /\b\d+\.\d+\.\d+\b/.exec(r.stdout)?.[0] ?? null : null;
}

// The form to write, with what it rests on. `chosen`: the person chose the shell form.
// `named`: the version that the caller read in the host that is used.
export function chooseForm({chosen = false, named = null, env = process.env} = {}) {
  let given = null;
  if (named !== null) {
    given = /^v?(\d+\.\d+\.\d+)(?![\d.])/.exec(String(named))?.[1];
    if (!given) throw Error('--host-version takes the version of the host, such as 2.1.336');
  }
  if (chosen) return {form: 'shell', chosen: true, note: 'shell form, chosen'};
  const terminal = terminalVersion(env);
  if (!given && !terminal) return {form: 'shell', note: 'shell form, because the version of the host is not known; it works on every version. Read the version in the host that is used and add --host-version <version>: from ' + EXEC_FROM + ' on the hooks start faster'};
  const fromTerminal = !given || (terminal && older(terminal, given)), hostVersion = fromTerminal ? terminal : given;
  const from = fromTerminal ? 'claude --version, the program in the terminal; the app may bring a version of its own, so give --host-version with that of the app if it is used' : '--host-version';
  return older(hostVersion, EXEC_FROM)
    ? {form: 'shell', hostVersion, from, note: `shell form, because version ${hostVersion} does not know the exec form, which came with ${EXEC_FROM}`}
    : {form: 'exec', hostVersion, from, note: 'exec form: the host starts node itself, which must be on its PATH'};
}

// The one entry for each project that needs no `node`: at every start of a session it says when the hooks
// cannot run, and is silent otherwise. It is a line for a POSIX shell and uses nothing but what the shell
// itself has, because PATH may lead nowhere.
const MARK = ': cadence-hook-watch;';
export const isWatch = hook => typeof hook?.command === 'string' && hook.command.startsWith(MARK);
export function watchEntry(folders) {
  const inJson = s => JSON.stringify(s).slice(1, -1), quoted = s => `'${s.replaceAll("'", "'\\''")}'`;
  const gone = folders.map(f => `[ -d "\${CLAUDE_PROJECT_DIR:-.}/"${quoted(f)} ] || w="$w "${quoted(inJson(`The folder ${f} with the hooks is not there. Install the packages of this project again, for example with npm ci.`))}`);
  const command = [MARK + ' w=; n=; IFS=:; set -f',
    'for p in $PATH; do case "$p" in /*) ;; *) continue ;; esac',
    'case "${OS-}${OSTYPE-}" in *Windows_NT*|*msys*|*cygwin*) if [ -f "$p/node.exe" ]; then n=1; break; fi; if [ -f "$p/node.cmd" ] || [ -f "$p/node.bat" ]; then break; fi ;; *) if [ -f "$p/node" ] && [ -x "$p/node" ]; then n=1; break; fi ;; esac',
    'done',
    `[ -n "$n" ] || w=${quoted(' PATH leads to no program node, so no hook can start. Install Node.js or repair PATH, then restart the host.')}`,
    ...gone,
    `[ -z "$w" ] || { m="Calls in this project are not checked.$w"; printf '%s' '{"systemMessage":"'"$m"'","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"'"$m"'"}}'; }`].join('; ');
  return {id: 'hook-watch', event: 'SessionStart', command, timeout: 10};
}
