// Publishes an over-the-air update (EAS Update) of the JavaScript and assets.
//
//   npm run update                       -> production channel, message = last commit subject
//   npm run update -- preview "Fix tabs" -> another channel and message
//
// Cloud builds get their public config (Firebase web config, Google client IDs) from eas.json's
// build env, but `eas update` bundles on this machine and never reads that. So copy the same values
// in here, or the update would ship without them, and the native fingerprint (which reads
// app.config.ts) would not match the store build.
import { execSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [channel = 'production', message] = process.argv.slice(2);
const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
const env = { ...process.env, ...eas.build.base.env, ...(eas.build[channel]?.env ?? {}) };
const text = message ?? execSync('git log -1 --pretty=%s', { encoding: 'utf8' }).trim();

const args = [
  'eas-cli@latest', 'update',
  '--channel', channel,
  '--environment', channel,
  '--message', text,
  '--platform', 'all',
  '--non-interactive',
];
// Windows can only start npx through a shell, which splits on spaces, so quote each argument there.
const win = process.platform === 'win32';
const result = spawnSync('npx', win ? args.map((a) => `"${a.replace(/"/g, '\\"')}"`) : args, {
  stdio: 'inherit',
  env,
  shell: win,
});
process.exit(result.status ?? 1);
