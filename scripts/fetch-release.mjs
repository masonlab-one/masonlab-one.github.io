// Writes src/data/design-tokens-release.json: the latest design-tokens GitHub release and its assets, for the
// download page. Uses GITHUB_TOKEN when set (GitHub Actions) to avoid the anonymous rate limit.
// If the request fails or there is no release yet, it writes { "tag": null } and the page links to the
// releases list instead, so a GitHub hiccup never breaks the build.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { org } from '../src/data/packages.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '../src/data/design-tokens-release.json');
const headers = { accept: 'application/vnd.github+json', 'user-agent': 'masonlab-site' };
if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

let release = { tag: null };
try {
  const response = await fetch(`https://api.github.com/repos/${org}/design-tokens/releases/latest`, { headers });
  if (response.ok) {
    const body = await response.json();
    release = {
      tag: body.tag_name,
      version: body.tag_name.replace(/^v/, ''),
      url: body.html_url,
      publishedAt: body.published_at,
      assets: body.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size })),
    };
  } else {
    console.warn(`design-tokens release: GitHub answered ${response.status}; the page will link to the releases list.`);
  }
} catch (error) {
  console.warn(`design-tokens release: ${error.message}; the page will link to the releases list.`);
}
writeFileSync(out, JSON.stringify(release, null, 2) + '\n');
console.log(`design-tokens release: ${release.tag ?? 'none'}`);
