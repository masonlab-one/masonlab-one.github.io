// Prints one hash of everything a build is made from: this repository's commit and every file the import scripts
// wrote (package list, imported docs, sidebar, latest design-tokens release). The deployed site carries it as
// /build-fingerprint.txt, so the hourly run can skip the build when nothing changed since the live site was built.
//
//   node scripts/fingerprint.mjs <commit>

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const inputs = ['src/content/docs/packages', 'src/data/packages.json', 'src/data/sidebar.json', 'src/data/redirects.json', 'src/data/design-tokens-release.json'];

const hash = createHash('sha256').update(`commit ${process.argv[2] ?? ''}\n`);
for (const file of inputs.flatMap((p) => walk(join(root, p))).sort()) {
  hash.update(`${relative(root, file).split('\\').join('/')}\n`).update(readFileSync(file)).update('\n');
}
console.log(hash.digest('hex'));

function walk(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => walk(join(path, name)));
}
