import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { targets, runServerGroup } from './quality-plan.mjs';

const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const npmVersion = process.env.npm_config_user_agent?.split(' ')[0];
if (process.versions.node !== engines.node || npmVersion !== `npm/${engines.npm}`) {
  console.error(`Run npm run test:all with Node ${engines.node} and npm ${engines.npm}.`);
  process.exit(1);
}
if (process.env.SNOW_CHROMIUM || process.env.SNOW_PLAYWRIGHT_MODULE) {
  console.error('Unset SNOW_CHROMIUM and SNOW_PLAYWRIGHT_MODULE for the pinned regression run.');
  process.exit(1);
}

const target = process.argv[2] ?? 'all';
if (target !== 'all' && !targets.includes(target)) throw Error('Unknown quality target');
const serverGroup = target.startsWith('server-');
const checks = serverGroup ? [
  ['Server build', ['--prefix', 'server', 'run', 'build']],
] : [
  ['Static analysis', ['run', 'lint']],
  ['Base tests', ['test']],
  ...(target === 'all' ? [['Server build and integration tests', ['--prefix', 'server', 'test']]] : []),
  ['Storage browser tests', ['run', 'test:browser']],
  ['Server browser tests', ['--prefix', 'server', 'run', 'test:browser']],
];

let failed = false;
for (const [name, args] of checks) {
  console.log(`\n[${name}] npm ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
    stdio: 'inherit',
  });
  if (result.error) console.error(result.error.message);
  console.log(`[${name}] ${result.status === null ? result.signal ?? 'failed to start' : `exit ${result.status}`}`);
  failed ||= result.status !== 0;
}
if (!failed && serverGroup) await runServerGroup(target);
process.exitCode = failed ? 1 : 0;
