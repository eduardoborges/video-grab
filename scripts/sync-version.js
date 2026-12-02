// Changesets only writes package.json. This copies the new version into the
// extension manifest and the Xcode project, and bumps the Xcode build number.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const write = (path, text) => writeFileSync(new URL(path, root), text);

const { version } = JSON.parse(read('apps/extension/package.json'));

const manifestPath = 'apps/extension/manifest.json';
write(manifestPath, read(manifestPath).replace(/"version": "[^"]*"/, `"version": "${version}"`));

const xcodePath = 'apps/safari/Video Grab.xcodeproj/project.xcproj';
const xcode = read(xcodePath);
const marketingVersions = [...xcode.matchAll(/"MARKETING_VERSION": "([^"]*)"/g)].map(([, value]) => value);
if (marketingVersions.some((value) => value !== version)) {
  const builds = [...xcode.matchAll(/"CURRENT_PROJECT_VERSION": "(\d+)"/g)].map(([, value]) => Number(value));
  const nextBuild = Math.max(...builds) + 1;
  write(
    xcodePath,
    xcode
      .replaceAll(/"MARKETING_VERSION": "[^"]*"/g, `"MARKETING_VERSION": "${version}"`)
      .replaceAll(/"CURRENT_PROJECT_VERSION": "\d+"/g, `"CURRENT_PROJECT_VERSION": "${nextBuild}"`),
  );
}

console.log(`Video Grab ${version}`);
