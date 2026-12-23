// The packages the site lists. scripts/import-docs.mjs finds them in the organization's repositories before every
// build (see scripts/discover-packages.mjs) and writes them to packages.json; nothing here is kept by hand.
// `id` is both the GitHub repository name under masonlab-one and the URL segment under /packages/.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const org = 'masonlab-one';

/** @typedef {{ name: string, url: string }} Registry */
/** @typedef {{ title: string, tagline: string, ecosystem: string, install: string, registries: Registry[] }} Variant One card: the packages of a repository that install from one ecosystem. */
/** @typedef {{ id: string, title: string, tagline: string, ecosystem: string, install: string | null, download: boolean, registries: Registry[], variants: Variant[] }} Package */

// Read from the project folder rather than next to this module: Astro bundles this file into dist/ for the build.
const file = join(process.cwd(), 'src/data/packages.json');

/** @type {Package[]} Newest repository first. Empty until `npm run import` has run. */
export const packages = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

export const repoUrl = (id) => `https://github.com/${org}/${id}`;

export const registryLabel = (url) =>
  url.includes('nuget.org') ? 'NuGet' : url.includes('npmjs.com') ? 'npm' : url.includes('pub.dev') ? 'pub.dev' : url.includes('pypi.org') ? 'PyPI' : 'Registry';

// The signed apt/dnf repository that the design-tokens release workflow keeps on that repository's gh-pages branch.
// GitHub serves every project Pages site of the org under this site's custom domain. Change this together with
// packaging/linux-repo in masonlab-one/design-tokens.
export const designTokensLinuxRepo = 'https://docs.masonlab.one/design-tokens';
