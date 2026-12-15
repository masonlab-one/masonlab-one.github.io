// Copies each package repository's docs/ folder into the site, so docs are written once, in the package repo.
//
//   node scripts/import-docs.mjs              clones docs/ from GitHub (main branch, sparse and shallow)
//   DOCS_SOURCE=../repos node ...             reads ../repos/<id>/docs instead (local checkouts)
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
import { org, packages, registryLabel, repoUrl } from '../src/data/packages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const contentRoot = join(root, 'src/content/docs/packages');
const cacheRoot = join(root, '.cache/repos');
const committed = new Set(['download.mdx']);
const pageExtensions = new Set(['.md', '.mdx']);
/** docs/ page file name -> its path, or null when two pages share the name (filled per package). */
const pageNames = new Map();

const summary = [];
for (const pkg of packages) {
  const repoDir = locateRepo(pkg.id);
  const docsDir = existsSync(join(repoDir, 'docs')) ? join(repoDir, 'docs') : null;
  const target = join(contentRoot, pkg.id);
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(target)) {
    if (!committed.has(entry)) rmSync(join(target, entry), { recursive: true, force: true });
  }
  const readme = join(repoDir, 'README.md');
  const readmeBody = existsSync(readme) ? convertReadme(readFileSync(readme, 'utf8'), pkg.id) : '';
  writeFileSync(join(target, 'index.md'), overviewPage(pkg, readmeBody));
  if (!docsDir) {
    summary.push(`${pkg.id}: no docs/ folder yet`);
    continue;
  }
  const files = walk(docsDir);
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
  summary.push(`${pkg.id}: ${files.filter((f) => pageExtensions.has(extname(f).toLowerCase())).length} pages`);
}
console.log(summary.join('\n'));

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

/** The package overview: links, install command, then the repository README (plain Markdown, so the table of contents
 *  lists the README's headings). */
function overviewPage(pkg, readmeBody) {
  const [primary, ...others] = pkg.registries;
  const link = (href, text, cls) => `<a class="ml-btn ${cls}" href="${href}">${text}</a>`;
  const buttons = [
    pkg.download && link(`/packages/${pkg.id}/download/`, 'Download', 'ml-btn-primary'),
    link(primary.url, registryLabel(primary.url), pkg.download ? 'ml-btn-secondary' : 'ml-btn-primary'),
    link(repoUrl(pkg.id), 'GitHub', 'ml-btn-secondary'),
    link(`${repoUrl(pkg.id)}/releases`, 'Releases', 'ml-btn-minimal'),
    link(`${repoUrl(pkg.id)}/blob/main/CHANGELOG.md`, 'Changelog', 'ml-btn-minimal'),
  ].filter(Boolean);
  const also = others.length
    ? `\nAlso on ${registryLabel(primary.url)}: ${others.map((r) => `[\`${r.name}\`](${r.url})`).join(', ')}.\n`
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
    '```sh',
    pkg.install,
    '```',
    '',
    `<div class="ml-actions">${buttons.join('')}</div>`,
    also,
    readmeBody || pkg.tagline,
    '',
  ].join('\n');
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
  return rewriteLinks(alertsToAsides(lines.slice(start).join('\n')), null, id);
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
  const step = /^_Step (\d+) of \d+/m.exec(lines.join('\n'));
  const front = ['---', `title: ${JSON.stringify(stripMarkdown(title))}`];
  if (isEntry) front.push('sidebar:', '  label: Guide', '  order: 1');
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
