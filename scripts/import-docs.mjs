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
import { describePackage, listRepositories, readAt } from './discover-packages.mjs';
import { org, registryLabel, repoUrl } from '../src/data/packages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const contentRoot = join(root, 'src/content/docs/packages');
const cacheRoot = join(root, '.cache/repos');
const committed = new Set(['download.mdx']);
const pageExtensions = new Set(['.md', '.mdx']);
/** Pages imported for the current package: { slug, title, label?, order, kind }. */
let pages = [];
/** Package id -> sidebar groups, written to src/data/sidebar.json for astro.config.mjs. */
const sidebar = {};
/** Old page URL -> new page URL, for pages that moved; written to src/data/redirects.json for astro.config.mjs. */
const redirects = {};
/** The repository being imported: its name and, per docs/ file, the site URL it lands on. */
const metaMarker = '<!-- ml-meta -->';
const stepsMarker = '<!-- ml-steps -->';
const kindLabels = { start: 'Get started', guide: 'Guide', reference: 'Reference' };
const kindRank = { intro: 0, start: 1, guide: 2, reference: 3 };
/** Troubleshooting always ends a section, also after a reference page shared from the main package. */
const last = (page) => (page.slug.endsWith('/troubleshooting') ? 1 : 0);

let ctx = { repo: '', urls: new Map() };

const packages = [];
const summary = [];
for (const repo of await listRepositories(org, root)) {
  const repoDir = locateRepo(repo.name);
  const pkg = await describePackage(repo, repoDir, root);
  if (!pkg) {
    summary.push(`${repo.name}: skipped, no README.md, or neither a package nor docs/`);
    continue;
  }
  const docsDir = existsSync(join(repoDir, 'docs')) ? join(repoDir, 'docs') : null;
  const files = docsDir ? walk(docsDir).map((f) => relative(docsDir, f).split('\\').join('/')) : [];
  const entries = splitByPackage(pkg, files);
  ctx = { repo: repo.name, urls: new Map(), readingOrder: readingOrder(docsDir, files) };
  let mainPages = [];
  for (const entry of entries) {
    for (const [rel, out] of entry.files) ctx.urls.set(rel, slugUrl(entry.id, out));
  }
  // Where each page used to be, when the whole repository was one package, so old links keep working.
  for (const [rel, url] of ctx.urls) {
    const old = slugUrl(repo.name, outputPath(rel, files));
    if (old !== url && pageExtensions.has(extname(rel).toLowerCase())) redirects[old] = url;
  }
  for (const entry of entries) {
    const target = join(contentRoot, entry.id);
    mkdirSync(target, { recursive: true });
    for (const name of readdirSync(target)) {
      if (!committed.has(name)) rmSync(join(target, name), { recursive: true, force: true });
    }
    pages = [];
    ctx.entry = entry;
    for (const [rel, out] of entry.files) {
      const file = join(target, out);
      mkdirSync(dirname(file), { recursive: true });
      ctx.file = file;
      if (pageExtensions.has(extname(rel).toLowerCase())) writeFileSync(file, convert(readFileSync(join(docsDir, rel), 'utf8'), rel));
      else cpSync(join(docsDir, rel), file);
    }
    // Pages of the main package that this one's readers need too: the ones whose opening lines name it.
    if (entry === entries[0]) mainPages = pages;
    else {
      for (const page of mainPages) {
        if (/^(guide|reference)$/.test(page.kind) && page.intro?.includes(entry.title)) pages.push({ ...page, order: 900 + page.order });
      }
    }
    // Numbered after the shared pages are in, so "Step 2 of 4" counts what the sidebar lists. A shared page keeps the
    // header of its own section; only this section's pages get theirs written.
    stepCards(pages, numberSteps(pages), entry);
    const readmePath = entry.readme ?? 'README.md';
    const readmeSource = entry.readme ? readAt(repoDir, entry.readme) : readFileSync(join(repoDir, 'README.md'), 'utf8');
    const readmeBody = convertReadme(readmeSource, posix.dirname(readmePath));
    writeFileSync(join(target, 'index.md'), overviewPage(entry, withoutTagline(readmeBody, entry), pages, readmePath));
    sidebar[entry.id] = sidebarGroups(entry, pages);
    const released = entry.registries.length ? entry.registries.map((r) => r.name).join(', ') : 'not released yet';
    summary.push(`${entry.id}: ${pages.length} pages (${released})`);
    const { files: _f, readme: _r, taglineSource: _t, ...listed } = entry;
    packages.push(listed);
  }
}
// Folders of packages that are gone or no longer listed.
for (const entry of existsSync(contentRoot) ? readdirSync(contentRoot) : []) {
  const dir = join(contentRoot, entry);
  if (!statSync(dir).isDirectory() || packages.some((p) => p.id === entry)) continue;
  for (const file of readdirSync(dir)) if (!committed.has(file)) rmSync(join(dir, file), { recursive: true, force: true });
}
for (const p of packages) delete redirects[`/packages/${p.id}/`];
writeFileSync(join(root, 'src/data/packages.json'), JSON.stringify(packages, null, 2) + '\n');
writeFileSync(join(root, 'src/data/sidebar.json'), JSON.stringify(sidebar, null, 2) + '\n');
writeFileSync(join(root, 'src/data/redirects.json'), JSON.stringify(redirects, null, 2) + '\n');
console.log(summary.join('\n'));

/**
 * One docs section per package of the repository. The repository's main package keeps the repository name as its
 * id (/packages/<repo>/); each other package (a JavaScript client next to a .NET library, the Dart port of an Angular
 * package) gets /packages/<repo>-<ecosystem>/ with:
 * - the docs/<dir>/ pages, where <dir> is the folder its manifest lives in (docs/npm/ for npm/package.json);
 * - docs/ pages whose file name names that folder or its ecosystem (docs/flows/python-sqlalchemy.md for python/);
 * - the README.md next to its manifest as its overview;
 * - in its sidebar, links to pages of the main package whose title names it (they stay where they are).
 * Everything else stays with the main package.
 */
function splitByPackage(pkg, files) {
  const variants = pkg.variants.length ? pkg.variants : [{ ...pkg, dir: null, readme: null }];
  const used = new Set();
  const entries = variants.map((v, i) => {
    let id = i === 0 ? pkg.id : `${pkg.id}-${slugify(v.ecosystem)}`;
    while (used.has(id)) id += '-2';
    used.add(id);
    const keywords = i === 0 ? [] : [v.dir, slugify(v.ecosystem), v.registries[0]?.registry].filter(Boolean).map((k) => k.toLowerCase());
    return {
      id,
      repo: pkg.id,
      title: v.title,
      tagline: v.tagline,
      taglineSource: i === 0 ? pkg.taglineSource : null,
      ecosystem: v.ecosystem,
      install: v.install ?? null,
      download: i === 0 && pkg.download,
      registries: v.registries,
      tool: Boolean(v.tool),
      readme: i === 0 ? null : v.readme,
      dir: i === 0 ? null : v.dir,
      keywords,
      files: [],
    };
  });
  const owned = new Map(entries.map((e) => [e, []]));
  for (const rel of files) {
    const top = rel.includes('/') ? rel.split('/')[0] : null;
    const words = posix.basename(rel).replace(/\.[^.]+$/, '').toLowerCase().split(/[-_.]+/);
    const byFolder = entries.find((e, i) => i > 0 && e.dir && top === e.dir);
    const byName = !byFolder && !/^(readme|index)\.mdx?$/i.test(rel) ? entries.find((e, i) => i > 0 && e.keywords.some((k) => words.includes(k))) : null;
    const owner = byFolder ?? byName ?? entries[0];
    owned.get(owner).push({ rel, inner: byFolder ? rel.slice(top.length + 1) : byName ? posix.basename(rel) : rel });
  }
  for (const entry of entries) {
    const list = owned.get(entry);
    entry.files = list.map(({ rel, inner }) => [rel, outputPath(inner, list.map((x) => x.inner))]);
  }
  for (const entry of entries) {
    entry.siblings = entries.filter((e) => e !== entry).map((e) => ({ id: e.id, title: e.title, ecosystem: e.ecosystem }));
    delete entry.keywords;
  }
  return entries;
}

function slugify(s) {
  return s.toLowerCase().replace(/\.net/g, 'dotnet').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Site URL of a page, from its package id and its path inside the package folder. */
function slugUrl(id, out) {
  const slug = out
    .replace(/\.mdx?$/i, '')
    .split('/')
    .map((part) => part.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'))
    .join('/');
  return `/packages/${id}/${slug}/`;
}

/** The sidebar for one package: Get started, Guides, Reference, each in reading order. */
function sidebarGroups(pkg, list) {
  const sorted = [...list].sort((a, b) => last(a) - last(b) || a.order - b.order || a.title.localeCompare(b.title));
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

/** The README body without the sentence the header card already shows as the tagline (line breaks may differ). */
function withoutTagline(body, pkg) {
  if (!pkg.taglineSource) return body;
  const words = pkg.taglineSource.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const match = new RegExp(`^\\s*${words.join('\\s+')}[ \\t]*\\n?[ \\t]*`).exec(body);
  return match ? body.slice(match[0].length) : body;
}

/** The package overview: a header card (what it is, install, links), cards into the docs, then the README. */
function overviewPage(pkg, readmeBody, list, readmePath) {
  const [primary, ...others] = pkg.registries;
  const link = (href, text, cls) => `<a class="ml-btn ${cls}" href="${href}">${text}</a>`;
  const buttons = [
    pkg.download && link(`/packages/${pkg.id}/download/`, 'Download', 'ml-btn-primary'),
    primary && link(primary.url, registryLabel(primary.url), pkg.download ? 'ml-btn-secondary' : 'ml-btn-primary'),
    link(repoUrl(pkg.repo), 'GitHub', primary || pkg.download ? 'ml-btn-secondary' : 'ml-btn-primary'),
    link(`${repoUrl(pkg.repo)}/releases`, 'Releases', 'ml-btn-minimal'),
    link(`${repoUrl(pkg.repo)}/blob/main/CHANGELOG.md`, 'Changelog', 'ml-btn-minimal'),
  ].filter(Boolean);
  // Every other package, grouped by registry: "Also on NuGet: a, b. On npm: c."
  const byRegistry = new Map();
  for (const r of others) byRegistry.set(registryLabel(r.url), [...(byRegistry.get(registryLabel(r.url)) ?? []), r]);
  const also = [...byRegistry]
    .map(([label, list], i) => `${i === 0 ? 'Also on' : 'On'} ${label}: ${list.map((r) => `<a href="${r.url}"><code>${esc(r.name)}</code></a>`).join(', ')}.`)
    .join(' ');
  // The other packages of the same repository, each with its own docs.
  const siblings = pkg.siblings?.length
    ? `<p class="ml-also">Also from this repository: ${pkg.siblings.map((s) => `<a href="/packages/${s.id}/"><code>${esc(s.title)}</code></a> (${esc(s.ecosystem)})`).join(', ')}.</p>`
    : '';
  const byKind = (kind) => list.filter((p) => p.kind === kind).sort((a, b) => a.order - b.order);
  const first = (kind, slugPart) => byKind(kind).find((p) => !slugPart || p.slug.endsWith(slugPart)) ?? byKind(kind)[0];
  // Card titles are the page titles, so the card and the sidebar never name a page differently.
  const guides = byKind('guide').length;
  const reference = byKind('reference').find((p) => p.slug.endsWith('/reference'));
  const troubleshooting = byKind('reference').find((p) => p.slug.endsWith('/troubleshooting'));
  const cards = [
    ['Getting started', 'Install it and get to a first working result, step by step.', first('start')],
    ['Guides', `${guides} ${guides === 1 ? 'guide' : 'guides'}, one task each, in the order an app meets them.`, first('guide')],
    [reference?.title, pkg.tool ? 'Every command, option and setting in one place.' : 'Every public type, option and setting in one place.', reference],
    [troubleshooting?.title, 'Fixes for the errors people hit first, and common questions.', troubleshooting],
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
    `editUrl: ${JSON.stringify(`${repoUrl(pkg.repo)}/edit/main/${readmePath}`)}`,
    '---',
    '',
    `<div class="ml-pkg"><p class="ml-pkg-eco">${esc(pkg.ecosystem)}</p><p class="ml-pkg-tagline">${esc(pkg.tagline)}</p>`,
    '',
    ...(pkg.install ? ['```sh', pkg.install, '```'] : ['<p class="ml-also">Not released yet: build it from the GitHub repository.</p>']),
    '',
    `<div class="ml-actions">${buttons.join('')}</div>${also ? `<p class="ml-also">${also}</p>` : ''}${siblings}</div>`,
    '',
    cardHtml,
    '',
    readmeBody || '',
    '',
  ].join('\n');
}


function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Markdown inline code and emphasis to HTML, for text placed inside HTML blocks. */
function inline(s) {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/** A README without its logo, title and badge lines, which the overview page already shows. fromDir: its folder in
 *  the repository ('.' for the root README). */
function convertReadme(source, fromDir) {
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
  return rewriteLinks(alertsToAsides(body.join('\n')), fromDir, true);
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Where a docs/ file lands, relative to its package folder. Pages are flattened (docs/flows/x.md -> x.md) so the
 *  sidebar lists them in reading order in one list; a name used twice among `all` keeps its folder. */
function outputPath(rel, all) {
  if (/^(readme|index)\.mdx?$/i.test(rel)) return 'guide.md';
  const name = posix.basename(rel);
  const twice = all.filter((r) => posix.basename(r) === name).length > 1;
  const out = pageExtensions.has(posix.extname(name).toLowerCase()) && !twice ? name : rel;
  return committed.has(out) ? `docs-${out}` : out;
}


/** One docs/ page of the repository being imported (ctx), as a site page. */
function convert(source, rel) {
  let text = source.replace(/\r\n/g, '\n');
  let title;
  if (text.startsWith('---\n')) {
    // Already has front matter; keep it and only rewrite links.
    return rewriteLinks(text, posix.dirname(`docs/${rel}`), false);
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
  // Pages without that line take their place from the "Reading order" table of docs/README.md, if it lists them.
  const step = stepAt >= 0 ? /^_Step (\d+) of (\d+)/.exec(lines[stepAt]) : ctx.readingOrder.has(rel) ? [null, ctx.readingOrder.get(rel)] : null;
  const base = posix.basename(rel).replace(/\.mdx?$/i, '').toLowerCase();
  const kind = isEntry ? 'intro' : base === 'getting-started' ? 'start' : /^(reference|troubleshooting)$/.test(base) ? 'reference' : 'guide';
  // Every page but the introduction gets the same header line: its kind and its step in this package's reading order.
  // The step is counted later (numberSteps), from the section's own pages, so a page moved to another package's
  // section never says "Step 9 of 16" in a section of one page.
  if (stepAt >= 0) lines[stepAt] = metaMarker;
  else if (!isEntry) lines.splice(Math.max(0, lines.findIndex((l) => l.trim() !== '')), 0, metaMarker, '');
  const plainTitle = pageTitle(stripMarkdown(title), base, kind, ctx.entry);
  title = isEntry ? 'Introduction' : plainTitle;
  pages.push({
    slug: ctx.urls.get(rel).replace(/^\/|\/$/g, ''),
    intro: lines.slice(0, 12).join(' '),
    title: isEntry ? 'Introduction' : plainTitle,
    order: isEntry ? 1 : step ? Number(step[1]) + 1 : 1000,
    kind,
    file: ctx.file,
  });
  if (isEntry) readingOrderToCards(lines);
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
  front.push(`editUrl: ${JSON.stringify(`${repoUrl(ctx.repo)}/edit/main/docs/${rel}`)}`, '---', '');
  return front.join('\n') + rewriteLinks(alertsToAsides(lines.join('\n')), posix.dirname(`docs/${rel}`), false);
}

/** docs/README.md's "Reading order" table as a map from page (relative to docs/) to its step number. */
function readingOrder(docsDir, files) {
  const order = new Map();
  const readme = docsDir && files.find((f) => /^readme\.md$/i.test(f));
  if (!readme) return order;
  const lines = readFileSync(join(docsDir, readme), 'utf8').split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+.*reading order/i.test(l));
  if (at < 0) return order;
  for (const line of lines.slice(at + 1)) {
    if (/^##\s/.test(line)) break;
    const m = /^\|\s*(\d+)\s*\|\s*\[[^\]]*\]\(([^)#]+)/.exec(line);
    if (m) order.set(posix.normalize(m[2]), Number(m[1]));
  }
  return order;
}

/** Writes each page's header line, "Guide · Step 3 of 9", in the order the sidebar lists the section's pages. */
function numberSteps(list) {
  const steps = list
    .filter((p) => p.kind !== 'intro')
    .sort(
      (a, b) =>
        kindRank[a.kind] - kindRank[b.kind] || last(a) - last(b) || a.order - b.order || a.title.localeCompare(b.title),
    );
  const numbers = new Map();
  steps.forEach((page, i) => {
    numbers.set(`/${page.slug}/`, i + 1);
    const meta = `<p class="ml-meta"><span>${kindLabels[page.kind]}</span><span>Step ${i + 1} of ${steps.length}</span></p>`;
    writeFileSync(page.file, readFileSync(page.file, 'utf8').replace(metaMarker, meta));
  });
  return numbers;
}

/** The "Reading order" table on the docs entry page becomes numbered cards. */
function readingOrderToCards(lines) {
  const at = lines.findIndex((l) => /^##\s+Reading order/i.test(l));
  if (at < 0) return;
  const tableStart = lines.findIndex((l, i) => i > at && l.trim().startsWith('|'));
  if (tableStart < 0) return;
  let end = tableStart;
  while (end < lines.length && lines[end].trim().startsWith('|')) end++;
  const rows = lines.slice(tableStart + 2, end).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const parsed = rows.map(([, page, what]) => {
    const m = /\[([^\]]+)\]\(([^)#]+)[^)]*\)/.exec(page ?? '');
    return m && { text: m[1], url: ctx.urls.get(posix.normalize(m[2])), what: what ?? '' };
  });
  if (!parsed.every(Boolean)) return;
  // The cards are written once the section's pages are numbered (stepCards), so they show the same titles and steps.
  ctx.introCards = { file: ctx.file, rows: parsed };
  lines.splice(tableStart, end - tableStart, stepsMarker);
}

/** The introduction's reading-order cards: this section's pages with their sidebar titles and step numbers. Pages
 *  that moved to another package's section are left out; the overview links those packages. */
function stepCards(list, steps, entry) {
  const intro = ctx.introCards;
  if (!intro) return;
  ctx.introCards = null;
  const bySlug = new Map(list.map((p) => [`/${p.slug}/`, p]));
  const cards = intro.rows
    .filter((r) => bySlug.has(r.url))
    .map((r) => [steps.get(r.url), bySlug.get(r.url), r.what])
    .sort((a, b) => a[0] - b[0])
    .map(([n, page, what]) => `<a class="ml-step-card" href="${page.slug ? `/${page.slug}/` : ''}"><span class="ml-step-n">${n}</span><span><strong>${esc(page.title)}</strong><span>${inline(what)}</span></span></a>`);
  const others = entry.siblings?.length && intro.rows.some((r) => r.url && !bySlug.has(r.url))
    ? `\n\n<p class="ml-also">${entry.siblings.map((s) => `<a href="/packages/${s.id}/"><code>${esc(s.title)}</code></a>`).join(', ')} ${entry.siblings.length === 1 ? 'has its' : 'have their'} own docs.</p>`
    : '';
  writeFileSync(intro.file, readFileSync(intro.file, 'utf8').replace(stepsMarker, `<div class="ml-steps">${cards.join('')}</div>${others}`));
}

/**
 * The same name for the same kind of page in every package. Each package has its own section, so a title that names
 * its ecosystem ("Dart: Dio", "GitHub Actions with npm", "npm reference") drops it, and the standard pages are always
 * "Getting started", "API reference" ("Reference" for a command-line tool) and "Troubleshooting and FAQ".
 */
function pageTitle(title, base, kind, entry) {
  if (kind === 'start') return 'Getting started';
  if (base === 'reference') return entry?.tool ? 'Reference' : 'API reference';
  if (base === 'troubleshooting') return 'Troubleshooting and FAQ';
  const words = [entry?.ecosystem, entry?.dir, ...(entry?.registries ?? []).map((r) => registryWord(r.url))]
    .filter(Boolean)
    .flatMap((w) => [w, ...w.split(/\s+and\s+/)])
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length || entry === undefined) return title;
  const any = `(?:${words.join('|')})(?:\\s+and\\s+(?:${words.join('|')}))*`;
  const tidy = title
    .replace(new RegExp(`^${any}\\s*:\\s*`, 'i'), '')
    .replace(new RegExp(`\\s+(?:with|for|in)\\s+${any}$`, 'i'), '');
  // Capitalise a plain word ("reference"), never a code name ("package:http").
  return !tidy ? title : /^[a-z]+(\s|$)/.test(tidy) ? tidy[0].toUpperCase() + tidy.slice(1) : tidy;
}

function registryWord(url) {
  return /npmjs/.test(url) ? 'npm' : /pub\.dev/.test(url) ? 'pub' : /pypi/.test(url) ? 'PyPI' : /nuget/.test(url) ? 'NuGet' : null;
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

/** fromDir: the folder of the file in the repository; fromReadme: it is a README (not copied next to docs/ files). */
function rewriteLinks(text, fromDir, fromReadme) {
  const id = ctx.repo;
  const pageUrl = (inDocs) => ctx.urls.get(inDocs) ?? `${repoUrl(id)}/blob/main/docs/${inDocs}`;
  const fix = (target) => {
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return target;
    const [pathPart, hash = ''] = target.split('#');
    if (!pathPart) return target;
    const resolved = posix.normalize(posix.join(fromDir, pathPart));
    const anchor = hash ? `#${hash}` : '';
    if (resolved.startsWith('docs/')) {
      const inDocs = resolved.slice('docs/'.length);
      if (pageExtensions.has(posix.extname(inDocs).toLowerCase())) return pageUrl(inDocs) + anchor;
      if (fromReadme) return `${repoUrl(id)}/blob/main/${resolved}${anchor}`;
      return target; // images and other files are copied next to the page, so the relative path still works
    }
    if (resolved === 'docs') return pageUrl('README.md') + anchor;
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
