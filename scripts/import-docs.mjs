// Copies each package repository's docs/ folder into the site, so docs are written once, in the package repo.
//
//   node scripts/import-docs.mjs              clones docs/ from GitHub (main branch, sparse and shallow)
//   DOCS_SOURCE=../repos node ...             reads ../repos/<id>/docs instead (local checkouts)
//
// Which repositories are packages, and what their cards say, is found by scripts/discover-packages.mjs and written to
// src/data/packages.json, which the rest of the site reads through src/data/packages.mjs.
//
// For every package it writes src/content/docs/packages/<id>/**: an overview page (index.md: links, install command
// and the repository README), plus the docs/ pages. These files are not committed (.gitignore lists them) and each run
// replaces them; hand-written pages such as design-tokens/download.mdx are committed and left alone.
//
// What changes on the way in:
// - docs/README.md (or index.md) becomes the "Guide" page; the other files keep their paths.
// - The first "# Heading" becomes the page title (front matter) and is removed from the body.
// - Links to other docs pages become site links; links to anything else in the repo become GitHub links.
// - GitHub alerts (> [!NOTE], > [!WARNING] ...) become Starlight asides.
// - Mermaid code fences are left as they are; astro-mermaid renders them.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describePackage, listRepositories } from './discover-packages.mjs';
import { org, registryLabel, repoUrl } from '../src/data/packages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const contentRoot = join(root, 'src/content/docs/packages');
const cacheRoot = join(root, '.cache/repos');
const committed = new Set(['download.mdx']);
const pageExtensions = new Set(['.md', '.mdx']);
/** docs/ page file name -> its path, or null when two pages share the name (filled per package). */
const pageNames = new Map();
/** Pages imported for the current package: { slug, title, label?, order, kind, summary }. */
let pages = [];
/** Package id -> sidebar groups, written to src/data/sidebar.json for astro.config.mjs. */
const sidebar = {};

const packages = [];
const summary = [];
for (const repo of await listRepositories(org, root)) {
  const repoDir = locateRepo(repo.name);
  const pkg = await describePackage(repo, repoDir, root);
  if (!pkg) {
    summary.push(`${repo.name}: skipped, no README.md, or neither a package nor docs/`);
    continue;
  }
  packages.push(pkg);
  const docsDir = existsSync(join(repoDir, 'docs')) ? join(repoDir, 'docs') : null;
  const target = join(contentRoot, pkg.id);
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(target)) {
    if (!committed.has(entry)) rmSync(join(target, entry), { recursive: true, force: true });
  }
  const readme = join(repoDir, 'README.md');
  const readmeBody = existsSync(readme) ? convertReadme(readFileSync(readme, 'utf8'), pkg.id) : '';
  pages = [];
  const files = docsDir ? walk(docsDir) : [];
  pageNames.clear();
  const seen = new Set();
  for (const f of files) {
    const rel = relative(docsDir, f).split('\\').join('/');
    const name = posix.basename(rel);
    if (!pageExtensions.has(posix.extname(name).toLowerCase())) continue;
    pageNames.set(name, seen.has(name) ? null : rel); // null: the name is taken twice, keep both folders
    seen.add(name);
  }
  for (const file of files) {
    const rel = relative(docsDir, file).split('\\').join('/');
    const out = join(target, outputPath(rel));
    mkdirSync(dirname(out), { recursive: true });
    if (pageExtensions.has(extname(rel).toLowerCase())) {
      writeFileSync(out, convert(readFileSync(file, 'utf8'), rel, pkg.id));
    } else {
      cpSync(file, out);
    }
  }
  writeFileSync(join(target, 'index.md'), overviewPage(pkg, withoutTagline(readmeBody, pkg), pages));
  sidebar[pkg.id] = sidebarGroups(pkg, pages);
  const released = pkg.registries.length ? pkg.registries.map((r) => r.name).join(', ') : 'not released yet';
  summary.push(`${pkg.id}: ${pages.length} pages (${released})`);
}
// Folders of repositories that are gone or no longer listed.
for (const entry of existsSync(contentRoot) ? readdirSync(contentRoot) : []) {
  const dir = join(contentRoot, entry);
  if (!statSync(dir).isDirectory() || packages.some((p) => p.id === entry)) continue;
  for (const file of readdirSync(dir)) if (!committed.has(file)) rmSync(join(dir, file), { recursive: true, force: true });
}
writeFileSync(join(root, 'src/data/packages.json'), JSON.stringify(packages.map(({ taglineSource: _, ...p }) => p), null, 2) + '\n');
writeFileSync(join(root, 'src/data/sidebar.json'), JSON.stringify(sidebar, null, 2) + '\n');
console.log(summary.join('\n'));

/** The sidebar for one package: Get started, Guides, Reference, each in reading order. */
function sidebarGroups(pkg, list) {
  const sorted = [...list].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  const pick = (kind) => sorted.filter((p) => p.kind === kind).map((p) => ({ slug: p.slug, label: p.label ?? p.title }));
  const start = [
    { slug: `packages/${pkg.id}`, label: 'Overview' },
    ...(pkg.download ? [{ slug: `packages/${pkg.id}/download`, label: 'Download' }] : []),
    ...pick('intro'),
    ...pick('start'),
  ];
  return [
    { label: 'Get started', items: start },
    { label: 'Guides', items: pick('guide') },
    { label: 'Reference', items: pick('reference') },
  ].filter((g) => g.items.length);
}

/** A checkout holding at least README.md and docs/ of the package repository. */
function locateRepo(id) {
  if (process.env.DOCS_SOURCE) return join(process.env.DOCS_SOURCE, id);
  const repoDir = join(cacheRoot, id);
  rmSync(repoDir, { recursive: true, force: true });
  mkdirSync(cacheRoot, { recursive: true });
  const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'ignore', 'inherit'] });
  git('clone', '--quiet', '--depth', '1', '--filter=blob:none', '--sparse', `https://github.com/${org}/${id}.git`, repoDir);
  git('-C', repoDir, 'sparse-checkout', 'set', 'docs'); // cone mode also keeps the top-level files (README.md)
  return repoDir;
}

/** The README body without the sentence the header card already shows as the tagline. */
function withoutTagline(body, pkg) {
  if (!pkg.taglineSource) return body;
  const at = body.indexOf(pkg.taglineSource);
  if (at < 0 || body.slice(0, at).trim() !== '') return body;
  return body.slice(at + pkg.taglineSource.length).replace(/^[ \t]*\n?[ \t]*/, '');
}

/** The package overview: a header card (what it is, install, links), cards into the docs, then the README. */
function overviewPage(pkg, readmeBody, list) {
  const [primary, ...others] = pkg.registries;
  const link = (href, text, cls) => `<a class="ml-btn ${cls}" href="${href}">${text}</a>`;
  const buttons = [
    pkg.download && link(`/packages/${pkg.id}/download/`, 'Download', 'ml-btn-primary'),
    primary && link(primary.url, registryLabel(primary.url), pkg.download ? 'ml-btn-secondary' : 'ml-btn-primary'),
    link(repoUrl(pkg.id), 'GitHub', primary || pkg.download ? 'ml-btn-secondary' : 'ml-btn-primary'),
    link(`${repoUrl(pkg.id)}/releases`, 'Releases', 'ml-btn-minimal'),
    link(`${repoUrl(pkg.id)}/blob/main/CHANGELOG.md`, 'Changelog', 'ml-btn-minimal'),
  ].filter(Boolean);
  // Every other package, grouped by registry: "Also on NuGet: a, b. On npm: c."
  const byRegistry = new Map();
  for (const r of others) byRegistry.set(registryLabel(r.url), [...(byRegistry.get(registryLabel(r.url)) ?? []), r]);
  const also = [...byRegistry]
    .map(([label, list], i) => `${i === 0 ? 'Also on' : 'On'} ${label}: ${list.map((r) => `<a href="${r.url}"><code>${esc(r.name)}</code></a>`).join(', ')}.`)
    .join(' ');
  const byKind = (kind) => list.filter((p) => p.kind === kind).sort((a, b) => a.order - b.order);
  const first = (kind, slugPart) => byKind(kind).find((p) => !slugPart || p.slug.endsWith(slugPart)) ?? byKind(kind)[0];
  const cards = [
    ['Get started', 'Install it and get to a first working result, step by step.', first('start')],
    ['Guides', `${byKind('guide').length} guides, one task each, in the order an app meets them.`, first('guide')],
    ['API reference', 'Every public type, option and setting in one place.', first('reference', '/reference')],
    ['Troubleshooting', 'Fixes for the errors people hit first, and common questions.', first('reference', '/troubleshooting')],
  ].filter(([, , page]) => page);
  const cardHtml = cards.length
    ? `<div class="ml-cards">${cards.map(([title, text, page]) => `<a class="ml-card" href="/${page.slug}/"><strong>${title}</strong><span>${text}</span></a>`).join('')}</div>`
    : '';
  return [
    '---',
    `title: ${JSON.stringify(pkg.title)}`,
    `description: ${JSON.stringify(pkg.tagline)}`,
    'sidebar:',
    '  label: Overview',
    '  order: 0',
    `editUrl: ${JSON.stringify(`${repoUrl(pkg.id)}/edit/main/README.md`)}`,
    '---',
    '',
    `<div class="ml-pkg"><p class="ml-pkg-eco">${esc(pkg.ecosystem)}</p><p class="ml-pkg-tagline">${esc(pkg.tagline)}</p>`,
    '',
    ...(pkg.install ? ['```sh', ...installLines(pkg), '```'] : ['<p class="ml-also">Not released yet: build it from the GitHub repository.</p>']),
    '',
    `<div class="ml-actions">${buttons.join('')}</div>${also ? `<p class="ml-also">${also}</p>` : ''}</div>`,
    '',
    cardHtml,
    '',
    readmeBody || '',
    '',
  ].join('\n');
}

/** One install command per ecosystem, each under a comment naming it when there is more than one. */
function installLines(pkg) {
  const variants = pkg.variants ?? [];
  if (variants.length < 2) return [pkg.install];
  return variants.flatMap((v, i) => [...(i ? [''] : []), `# ${v.ecosystem}`, v.install]);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Markdown inline code and emphasis to HTML, for text placed inside HTML blocks. */
function inline(s) {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/** The repository README without its logo, title and badge lines, which the overview page already shows. */
function convertReadme(source, id) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  let sawTitle = false;
  while (start < lines.length) {
    const line = lines[start].trim();
    if (line === '' || line.startsWith('[![') || /^<p align="center"><img\b/.test(line)) start++;
    else if (!sawTitle && /^#\s/.test(line)) {
      sawTitle = true;
      start++;
    } else break;
  }
  // Licence and contributing sections belong on GitHub; the site footer links there.
  const body = [];
  let skipping = false;
  let inFence = false;
  for (const line of lines.slice(start)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && /^##\s/.test(line)) skipping = /^##\s+(licen[cs]e|contributing)\b/i.test(line);
    if (!skipping) body.push(line);
  }
  return rewriteLinks(alertsToAsides(body.join('\n')), null, id);
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Where a docs/ file lands, relative to the package folder. Pages are flattened (docs/flows/x.md -> x.md) so the
 *  sidebar lists them in reading order in one list; a name used twice keeps its folder. */
function outputPath(rel) {
  const isEntry = /^(readme|index)\.mdx?$/i.test(rel);
  if (isEntry) return 'guide.md';
  const name = posix.basename(rel);
  const flat = pageExtensions.has(posix.extname(name).toLowerCase()) && (pageNames.get(name) ?? rel) === rel;
  const out = flat ? name : rel;
  return committed.has(out) ? `docs-${out}` : out;
}

/** Site URL of a docs/ page. */
function pageUrl(id, rel) {
  const out = outputPath(rel).replace(/\.mdx?$/i, '');
  const slug = out
    .split('/')
    .map((part) => part.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'))
    .join('/');
  return `/packages/${id}/${slug}/`;
}

function convert(source, rel, id) {
  let text = source.replace(/\r\n/g, '\n');
  let title;
  if (text.startsWith('---\n')) {
    // Already has front matter; keep it and only rewrite links.
    return rewriteLinks(text, rel, id);
  }
  const lines = text.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence;
    const match = !inFence && /^#\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (match) {
      title = match[1];
      lines.splice(i, 1);
      break;
    }
  }
  title ??= rel.replace(/\.mdx?$/i, '').split('/').pop().replace(/[-_]/g, ' ');
  const isEntry = /^(readme|index)\.mdx?$/i.test(rel);
  // "_Step N of M_" under the title gives the reading order; pages without it sort after, by name.
  const stepAt = lines.findIndex((l) => /^_Step (\d+) of (\d+)/.test(l));
  const step = stepAt >= 0 ? /^_Step (\d+) of (\d+)/.exec(lines[stepAt]) : null;
  const base = posix.basename(rel).replace(/\.mdx?$/i, '').toLowerCase();
  const kind = isEntry ? 'intro' : base === 'getting-started' ? 'start' : /^(reference|troubleshooting)$/.test(base) ? 'reference' : 'guide';
  const kindLabel = { start: 'Get started', guide: 'Guide', reference: 'Reference', intro: 'Introduction' }[kind];
  if (step) lines[stepAt] = `<p class="ml-meta"><span>${kindLabel}</span><span>Step ${step[1]} of ${step[2]}</span></p>`;
  const plainTitle = stripMarkdown(title);
  if (isEntry) title = 'Introduction';
  pages.push({
    slug: pageUrl(id, rel).replace(/^\/|\/$/g, ''),
    title: isEntry ? 'Introduction' : plainTitle,
    order: isEntry ? 1 : step ? Number(step[1]) + 1 : 1000,
    kind,
  });
  if (isEntry) readingOrderToCards(lines, id);
  const front = ['---', `title: ${JSON.stringify(stripMarkdown(title))}`];
  if (isEntry) front.push('sidebar:', '  label: Introduction', '  order: 1');
  else if (step) front.push('sidebar:', `  order: ${Number(step[1]) + 1}`);
  // The page-to-page nav list at the end duplicates Starlight's previous/next links.
  const nav = lines.findIndex((l) => l.trim() === '<!-- nav -->');
  if (nav >= 0) {
    lines.splice(nav);
    while (lines.length && /^(\s*|---)$/.test(lines.at(-1))) lines.pop();
    lines.push('');
  }
  front.push(`editUrl: ${JSON.stringify(`${repoUrl(id)}/edit/main/docs/${rel}`)}`, '---', '');
  return front.join('\n') + rewriteLinks(alertsToAsides(lines.join('\n')), rel, id);
}

/** The "Reading order" table on the docs entry page becomes numbered cards. */
function readingOrderToCards(lines, id) {
  const at = lines.findIndex((l) => /^##\s+Reading order/i.test(l));
  if (at < 0) return;
  const tableStart = lines.findIndex((l, i) => i > at && l.trim().startsWith('|'));
  if (tableStart < 0) return;
  let end = tableStart;
  while (end < lines.length && lines[end].trim().startsWith('|')) end++;
  const rows = lines.slice(tableStart + 2, end).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const cards = rows
    .map(([n, page, what]) => {
      const m = /\[([^\]]+)\]\(([^)]+)\)/.exec(page ?? '');
      if (!m) return null;
      return `<a class="ml-step-card" href="${m[2]}"><span class="ml-step-n">${esc(n)}</span><span><strong>${inline(m[1])}</strong><span>${inline(what ?? '')}</span></span></a>`;
    })
    .filter(Boolean);
  if (cards.length === rows.length) lines.splice(tableStart, end - tableStart, `<div class="ml-steps">${cards.join('')}</div>`);
}

function stripMarkdown(s) {
  return s.replace(/`([^`]+)`/g, '$1').replace(/\*\*?([^*]+)\*\*?/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}

function alertsToAsides(text) {
  const kinds = { NOTE: 'note', TIP: 'tip', IMPORTANT: 'note', WARNING: 'caution', CAUTION: 'danger' };
  return text.replace(/^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n((?:>.*\n?)*)/gm, (_, kind, body) => {
    const inner = body.replace(/^> ?/gm, '').trimEnd();
    return `:::${kinds[kind]}\n${inner}\n:::\n`;
  });
}

/** rel: path inside docs/, or null for the README at the repository root. */
function rewriteLinks(text, rel, id) {
  const fromDir = rel === null ? '.' : posix.dirname(`docs/${rel}`);
  const fix = (target) => {
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return target;
    const [pathPart, hash = ''] = target.split('#');
    if (!pathPart) return target;
    const resolved = posix.normalize(posix.join(fromDir, pathPart));
    const anchor = hash ? `#${hash}` : '';
    if (resolved.startsWith('docs/')) {
      const inDocs = resolved.slice('docs/'.length);
      if (pageExtensions.has(posix.extname(inDocs).toLowerCase())) return pageUrl(id, inDocs) + anchor;
      if (rel === null) return `${repoUrl(id)}/blob/main/${resolved}${anchor}`;
      return target; // images and other files are copied next to the page, so the relative path still works
    }
    if (resolved === 'docs') return pageUrl(id, 'README.md') + anchor;
    const kind = posix.extname(resolved) ? 'blob' : 'tree';
    return `${repoUrl(id)}/${kind}/main/${resolved}${anchor}`;
  };
  let inFence = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return line
        .replace(/(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (_, a, t, b) => a + fix(t) + b)
        .replace(/^(\[[^\]]+\]:\s*)(\S+)/, (_, a, t) => a + fix(t))
        .replace(/(<(?:img|a)\b[^>]*?\s(?:src|href)=")([^"]+)(")/g, (_, a, t, b) => a + fix(t) + b);
    })
    .join('\n');
}
