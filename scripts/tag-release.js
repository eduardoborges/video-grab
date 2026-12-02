// Tags the release commit as v<version>. Run it after version-packages, once
// its changes are committed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../apps/extension/package.json', import.meta.url), 'utf8'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (git('status', '--porcelain')) {
  console.error('Commit the version changes before tagging.');
  process.exit(1);
}
git('tag', `v${version}`);
console.log(`Tagged v${version}. Push it with: git push --follow-tags`);
