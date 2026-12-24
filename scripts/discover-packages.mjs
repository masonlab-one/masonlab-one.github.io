// Finds the packages the site lists, so no one keeps a list by hand.
//
// Every public repository of the organization is listed, except forks, archived repositories, this site's own
// repository, and any repository with the topic `docs-site-exclude`. A repository shows up once it has a README.md and
// either a package manifest or a docs/ folder, so helper repositories (a Homebrew tap, a Scoop bucket) stay out.
// Everything on its cards and overview page comes from the repository itself:
//
// - title:      the README's first "# Heading"
// - tagline:    the README's first sentence (the repository description when that sentence is long or missing)
// - registries: the package manifests in the repository (*.csproj, package.json, pubspec.yaml, pyproject.toml) that are
//               published on NuGet, npm, pub.dev or PyPI; an unreleased package gets none
// - variants:   one card per ecosystem the repository ships to (.NET, Angular, JavaScript, Flutter, Python, ...), so a
//               repository with an npm or Python client next to its .NET packages shows each of them
// - install:    the README's own install command for the main package, or the registry's usual one
// - ecosystem:  from the registry and the manifest (.NET, CLI and .NET, Angular, Flutter, ...)
// - download:   true when the site has a hand-written src/content/docs/packages/<id>/download.mdx

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

export const excludeTopic = 'docs-site-exclude';

const headers = { accept: 'application/vnd.github+json', 'user-agent': 'masonlab-site' };
if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

/** The organization's repositories that may hold a package, newest first. */
export async function listRepositories(org, siteRoot) {
  if (process.env.DOCS_SOURCE) {
    // Local checkouts: every folder in DOCS_SOURCE, with GitHub's details where GitHub answers.
    const names = readdirSync(process.env.DOCS_SOURCE).filter(
      (name) => !name.startsWith('.') && statSync(join(process.env.DOCS_SOURCE, name)).isDirectory(),
    );
    const repos = await Promise.all(names.map(async (name) => (await github(`repos/${org}/${name}`).catch(() => null)) ?? { name }));
    return keep(repos, org, siteRoot);
  }
  const repos = [];
  for (let page = 1; ; page++) {
    const batch = await github(`orgs/${org}/repos?type=public&sort=created&direction=desc&per_page=100&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return keep(repos, org, siteRoot);
}

function keep(repos, org, siteRoot) {
  const site = siteRoot ? readSiteRepoName(siteRoot) : null;
  return repos
    .filter((r) => !r.fork && !r.archived && !r.private && !r.disabled)
    .filter((r) => r.name !== `${org}.github.io` && r.name !== site && r.name !== '.github')
    .filter((r) => !(r.topics ?? []).includes(excludeTopic))
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.name.localeCompare(b.name));
}

/** The folder name of this checkout, so DOCS_SOURCE=.. does not list the site as a package. */
function readSiteRepoName(siteRoot) {
  return siteRoot.split(/[\\/]/).filter(Boolean).pop();
}

async function github(path) {
  const response = await fetch(`https://api.github.com/${path}`, { headers });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
  return response.json();
}

/** The site's entry for one repository, or null when it has no README.md yet, or neither a package nor docs/. */
export async function describePackage(repo, repoDir, siteRoot) {
  const readmePath = join(repoDir, 'README.md');
  if (!existsSync(readmePath)) return null;
  const readme = readFileSync(readmePath, 'utf8').replace(/\r\n/g, '\n');
  const manifests = readManifests(repoDir);
  if (!manifests.length && !existsSync(join(repoDir, 'docs'))) return null;
  const published = await Promise.all(manifests.map(async (m) => ((await isPublished(m)) ? m : null)));
  const registries = order(published.filter(Boolean), readmeTitle(readme));
  // Every package is listed under its package id ("MasonLab.DataPort", "@masonlab/vault"), the name people install;
  // the README heading is used only when it is one of those ids, or when nothing is published yet.
  const heading = readmeTitle(readme);
  const title = registries.some((m) => m.id === heading) ? heading : (registries[0]?.id ?? heading ?? repo.name);
  const first = firstSentence(readme);
  const tagline = sentence(first && first.plain.length <= 220 ? first.plain : (repo.description ?? first?.plain ?? ''));
  const variants = groupByEcosystem(registries).map((group, i) => ({
    // Where the main package of the group lives, so its docs/<dir>/ pages and its own README can be found.
    dir: group[0].path.includes('/') ? group[0].path.split('/')[0] : null,
    readme: readmeNextTo(repoDir, group[0].path),
    title: i === 0 ? title : group[0].id,
    tagline: i === 0 ? tagline : sentence(group[0].description ?? tagline),
    ecosystem: ecosystem(group, repo.language),
    install: readmeInstall(readme, group[0].id) ?? defaultInstall(group[0]),
    registries: group.map((m) => ({ name: m.id, url: registryUrl(m) })),
    // A command-line tool: its reference page documents commands, so it is called "Reference", not "API reference".
    tool: group.some((m) => m.tool),
  }));
  return {
    id: repo.name,
    title,
    tagline,
    taglineSource: tagline === first?.plain ? first.raw : null,
    ecosystem: variants[0]?.ecosystem ?? ecosystem(order(manifests, readmeTitle(readme)), repo.language),
    install: variants[0]?.install ?? null,
    download: existsSync(join(siteRoot, 'src/content/docs/packages', repo.name, 'download.mdx')),
    registries: variants.flatMap((v) => v.registries),
    variants,
  };
}

/** The README.md in the folder of a package's manifest, when that folder is not the repository root. */
function readmeNextTo(repoDir, manifestPath) {
  const dir = posix.dirname(manifestPath);
  if (dir === '.') return null;
  const path = `${dir}/README.md`;
  return listFiles(repoDir).includes(path) ? path : null;
}

/** The published packages split by the ecosystem a developer installs them from, main package's group first. NuGet
 *  packages stay together (a tool and its library are one product); npm and pub.dev split by framework. */
function groupByEcosystem(registries) {
  const key = (m) => (m.registry === 'nuget' ? 'nuget' : `${m.registry}:${m.framework ?? ''}`);
  const groups = new Map();
  for (const m of registries) groups.set(key(m), [...(groups.get(key(m)) ?? []), m]);
  return [...groups.values()];
}

// ---- README ------------------------------------------------------------------------------------------------------

function readmeTitle(readme) {
  const match = /^#\s+(.+?)\s*#*\s*$/m.exec(readme);
  return match ? plain(match[1]) : null;
}

/** The first sentence of the README's first paragraph, as written (raw) and as plain text. */
function firstSentence(readme) {
  const lines = readme.split('\n');
  let i = lines.findIndex((l) => /^#\s/.test(l));
  i = i < 0 ? 0 : i + 1;
  while (i < lines.length && (lines[i].trim() === '' || /^\s*(\[!\[|<p\b|<img\b|<!--)/.test(lines[i]))) i++;
  const paragraph = [];
  while (i < lines.length && lines[i].trim() !== '' && !/^\s*(#|```|~~~|[-*>|] |\d+\. )/.test(lines[i])) paragraph.push(lines[i++].trim());
  if (!paragraph.length) return null;
  const text = paragraph.join(' ');
  // A full stop that ends a sentence: followed by a space or the end, and not inside `code`.
  let ticks = 0;
  let end = text.length;
  for (let k = 0; k < text.length; k++) {
    if (text[k] === '`') ticks++;
    if (ticks % 2 === 0 && /[.!?]/.test(text[k]) && (k === text.length - 1 || text[k + 1] === ' ')) {
      end = k + 1;
      break;
    }
  }
  const raw = text.slice(0, end);
  return { raw, plain: plain(raw) };
}

/** The README's install command for the main package: the first command line in a code block that names it. */
function readmeInstall(readme, id) {
  const verbs = /^(dotnet (add( \S+)? package|tool install)|npm (install|i)|pnpm add|yarn add|bun add|flutter pub add|dart pub add|pip install|uv (pip install|add)|poetry add)\b/;
  let inFence = false;
  for (const line of readme.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    const command = line.trim().replace(/\s+#.*$/, '');
    if (inFence && verbs.test(command) && command.split(/[\s:]+/).includes(id)) return command;
  }
  return null;
}

function plain(s) {
  return s
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

// ---- Manifests and registries ------------------------------------------------------------------------------------

/** Folders whose manifests are never shipped packages. */
const notShipped = /(^|\/)(tests?|samples?|examples?|example|benchmarks?|demo|docs|tools|kit|node_modules|\.github)\//i;

/** Package manifests in the repository: { registry: 'nuget' | 'npm' | 'pub' | 'pypi', id, tool?, framework?, description? }. */
function readManifests(repoDir) {
  const files = listFiles(repoDir).filter((f) => !notShipped.test(f));
  const manifests = [];
  for (const file of files) {
    if (file.endsWith('.csproj')) {
      const xml = readAt(repoDir, file);
      if (/<IsPackable>\s*false\s*</i.test(xml) || /<IsTestProject>\s*true\s*</i.test(xml)) continue;
      const id = /<PackageId>\s*([^<\s]+)\s*</.exec(xml)?.[1] ?? file.split('/').pop().replace(/\.csproj$/, '');
      manifests.push({ registry: 'nuget', id, path: file, tool: /<PackAsTool>\s*true\s*</i.test(xml) });
    } else if (file.split('/').pop() === 'package.json') {
      const json = safeJson(readAt(repoDir, file));
      if (!json?.name || json.private) continue;
      const deps = { ...json.peerDependencies, ...json.dependencies };
      const framework = deps['@angular/core'] ? 'Angular' : deps.react ? 'React' : deps.vue ? 'Vue' : null;
      manifests.push({ registry: 'npm', id: json.name, path: file, framework, description: json.description, tool: Boolean(json.bin) });
    } else if (file.split('/').pop() === 'pubspec.yaml') {
      const yaml = readAt(repoDir, file);
      const id = /^name:\s*([\w]+)\s*$/m.exec(yaml)?.[1];
      if (!id || /^publish_to:\s*['"]?none/m.test(yaml)) continue;
      const description = /^description:\s*['"]?(.+?)['"]?\s*$/m.exec(yaml)?.[1];
      manifests.push({ registry: 'pub', id, path: file, description, framework: /^\s+flutter:\s*\n\s+sdk:\s*flutter/m.test(yaml) ? 'Flutter' : 'Dart' });
    } else if (file.split('/').pop() === 'pyproject.toml') {
      const project = /^\[project\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(readAt(repoDir, file))?.[1] ?? '';
      const id = /^name\s*=\s*["']([^"']+)["']/m.exec(project)?.[1];
      if (!id) continue;
      const description = /^description\s*=\s*["']([^"']+)["']/m.exec(project)?.[1];
      manifests.push({ registry: 'pypi', id, path: file, description, framework: 'Python' });
    }
  }
  return manifests;
}

/** A tagline ends like a sentence, whichever source it came from (a repository description often has no full stop). */
function sentence(text) {
  const t = text.trim();
  return !t || /[.!?]$/.test(t) ? t : `${t}.`;
}

/** Every file in the repository's main branch, also in a sparse clone (the tree is there; contents load on demand). */
function listFiles(repoDir) {
  try {
    return execFileSync('git', ['-C', repoDir, 'ls-tree', '-r', '--name-only', 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

export function readAt(repoDir, file) {
  const onDisk = join(repoDir, file);
  if (existsSync(onDisk)) return readFileSync(onDisk, 'utf8');
  return execFileSync('git', ['-C', repoDir, 'show', `HEAD:${file}`], { encoding: 'utf8' });
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Whether a version of the package is on its registry. When the registry cannot be reached, assume it is. */
async function isPublished(m) {
  const url = {
    nuget: `https://api.nuget.org/v3-flatcontainer/${m.id.toLowerCase()}/index.json`,
    npm: `https://registry.npmjs.org/${m.id.replace('/', '%2f')}`,
    pub: `https://pub.dev/api/packages/${m.id}`,
    pypi: `https://pypi.org/pypi/${m.id}/json`,
  }[m.registry];
  try {
    const response = await fetch(url, { headers: { 'user-agent': 'masonlab-site' } });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return true;
  } catch (error) {
    console.warn(`${m.id}: could not ask ${new URL(url).host} (${error.message}); listing it as published.`);
    return true;
  }
}

/** The main package first (a command-line tool, else the package named like the README title, else the shortest
 *  id), then the others by name. */
function order(list, title) {
  const rank = (m) => (m.tool ? 0 : m.id === title ? 1 : 2);
  const [main, ...rest] = [...list].sort((a, b) => rank(a) - rank(b) || a.id.length - b.id.length || a.id.localeCompare(b.id));
  return main ? [main, ...rest.sort((a, b) => a.id.localeCompare(b.id))] : [];
}

function registryUrl(m) {
  return {
    nuget: `https://www.nuget.org/packages/${m.id}`,
    npm: `https://www.npmjs.com/package/${m.id}`,
    pub: `https://pub.dev/packages/${m.id}`,
    pypi: `https://pypi.org/project/${m.id}/`,
  }[m.registry];
}

function defaultInstall(m) {
  if (m.registry === 'nuget') return m.tool ? `dotnet tool install --global ${m.id}` : `dotnet add package ${m.id}`;
  if (m.registry === 'npm') return `npm install ${m.id}`;
  if (m.registry === 'pypi') return `pip install ${m.id}`;
  return m.framework === 'Flutter' ? `flutter pub add ${m.id}` : `dart pub add ${m.id}`;
}

function ecosystem(registries, language) {
  const main = registries[0];
  if (!main) return { 'C#': '.NET', 'F#': '.NET', TypeScript: 'TypeScript', JavaScript: 'JavaScript', Dart: 'Dart', Python: 'Python' }[language] ?? language ?? 'Source';
  if (main.registry === 'nuget') {
    if (!main.tool) return '.NET';
    return registries.some((m) => m.registry === 'nuget' && !m.tool) ? 'CLI and .NET' : '.NET tool';
  }
  if (main.registry === 'npm') return main.framework ?? 'JavaScript';
  return main.framework;
}
