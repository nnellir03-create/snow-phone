import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const targets = ['browser', 'server-1', 'server-2', 'server-3', 'server-4', 'server-5', 'server-6', 'server-7', 'server-8', 'server-9'];

export function docsOnly(event, raw) {
  if (event !== 'pull_request' || !raw || !raw.endsWith('\0')) return false;
  const fields = raw.slice(0, -1).split('\0');
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    if (!/^:(?:000000|100644) (?:000000|100644) [a-f0-9]+ [a-f0-9]+ [AMD]$/.test(fields[i]) ||
        !path || /[\x00-\x1f\\\uFFFD]/.test(path) || path.split('/').includes('..') ||
        !/^(?:[^/]+\/)*[^/]+\.md$/i.test(path)) return false;
  }
  return true;
}

function checkChanges() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return false;
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  // Check the actual merge tree. A code file renamed into docs must still count as a deletion.
  if (git('show', '-s', '--format=%P', 'HEAD').trim() !== pr.base.sha + ' ' + pr.head.sha) return false;
  const range = ['HEAD^1', 'HEAD', '--'];
  if (!docsOnly('pull_request', git('diff', '--raw', '-z', '--no-renames', ...range))) return false;
  execFileSync('git', ['diff', '--check', ...range], { stdio: ['ignore', 2, 2] });
  return true;
}
if (import.meta.main) console.log('docs=' + checkChanges());

// The last group also runs every unclassified integration case.
const divisions = {
  'browser-tool-bridge.test.mjs': ['B2[ab]', 'F304E2(?! protected )', 'F304D|F305', 'B2c',
    'F304E1|F304F0[1-6]', '(?:openai-compatible|gemini-native|anthropic-native) F3 |F304F07',
    'F304E2 protected ', 'B2d|F304C'],
  'character-wake.test.mjs': ['backend runs', 'PRIVATE calendar', 'PRIVATE music', 'PRIVATE instant',
    'PRIVATE offline', 'PRIVATE star', 'PRIVATE simulated', 'PRIVATE queued'],
};

export function serverPlan(target, files) {
  const index = targets.indexOf(target) - 1;
  const groups = targets.length - 1;
  if (index < 0) throw Error('Unknown server group');
  const filters = {};
  for (const [file, parts] of Object.entries(divisions)) {
    if (!files.includes(file) || parts.length + 1 !== groups) throw Error('Missing integration group for ' + file);
    const prior = parts.slice(0, index);
    // A negative name pattern also matches Node's parent file name and runs its entire tree.
    // Use a skip filter for previously assigned cases, including in the catch-all group.
    filters[file] = [
      ...(parts[index] ? ['--test-name-pattern=^(?:' + parts[index] + ')'] : []),
      ...(prior.length ? ['--test-skip-pattern=^(?:' + prior.join('|') + ')'] : []),
    ];
  }
  // Keep the longest browser suites apart even when adding a new file changes sort order.
  // Split the slowest bridge groups in runs 51479237602 and 51479723489 and start long suites first.
  const lanes = [['account-browser','wake-budget'], ['daily-flow'], ['couple-reading-flow','private-forum-refresh','private-book-import'],
    ['business-cutover'], ['archived-chat-browser'], ['character-daily'], ['amber-browser'],
    ['agent-wake-actions'], ['music-app-browser']];
  const heavy = new Set(lanes.flat().map(name => name + '.test.mjs'));
  // PR run 51559590934: move browser work off lanes 1 and 9 without
  // shifting every other file's round-robin assignment.
  const pinned = new Map([['sense-browser.test.mjs', 8], ['private-wallet-transfer.test.mjs', 2]]);
  const ordinary = files.filter(file => !Object.hasOwn(filters, file) && !heavy.has(file))
    .sort().filter((file, i) => (pinned.get(file) ?? i % groups + 1) === index + 1);
  ordinary.unshift(...lanes[index].map(name => name + '.test.mjs').filter(file => files.includes(file)));
  return { filters, ordinary };
}

export async function runServerGroup(target) {
  const files = readdirSync('server/tests').filter(name => name.endsWith('.test.mjs'));
  const { filters, ordinary } = serverPlan(target, files);
  if (!ordinary.length) throw Error('Empty server group');
  // Run the longest cutover scenarios on lane 7. Lane 4 keeps every
  // other case, including future names. Both use their own test process.
  const cutover = 'business-cutover.test.mjs';
  const media = '^(?:Chat media|A voice favorite|Media reuse|Saving a spoken|User cards|E3 |Role images )';
  if (files.includes(cutover)) {
    if (target === 'server-4') {
      const position = ordinary.indexOf(cutover);
      if (position < 0) throw Error('Unexpected cutover assignment');
      ordinary.splice(position, 1);
      filters[cutover] = ['--test-skip-pattern=' + media];
    }
    if (target === 'server-7') filters[cutover] = ['--test-name-pattern=' + media];
  }
  const commands = [
    ['server', '--test-concurrency=2', ...ordinary.map(file => 'tests/' + file)],
    ...Object.entries(filters).map(([file, options]) => [file, ...options, 'tests/' + file]),
  ];
  const results = await Promise.allSettled(commands.map(async ([name, ...args]) => {
    const dir = mkdtempSync(join(tmpdir(), 'part-'));
    const child = spawn(process.execPath, ['--test', ...args], {
      cwd: 'server', stdio: 'inherit', env: { ...process.env, TMP: dir, TEMP: dir, TMPDIR: dir },
    });
    const [code, signal] = await once(child, 'exit');
    console.log('[' + target + ' / ' + name + '] ' + (signal || 'exit ' + code));
    if (code !== 0) throw Error(name + ' failed');
  }));
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, target + ' failed');
}
