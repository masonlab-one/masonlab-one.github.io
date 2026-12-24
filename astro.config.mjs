// @ts-check
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import mermaid from 'astro-mermaid';
import { existsSync, readFileSync } from 'node:fs';
import { org, packages } from './src/data/packages.mjs';

// Written by scripts/import-docs.mjs: per package, the Get started / Guides / Reference groups in reading order.
const groups = existsSync('./src/data/sidebar.json') ? JSON.parse(readFileSync('./src/data/sidebar.json', 'utf8')) : {};
// Written by scripts/import-docs.mjs: old page URL -> new one, for pages that moved to another package's section.
const redirects = existsSync('./src/data/redirects.json') ? JSON.parse(readFileSync('./src/data/redirects.json', 'utf8')) : {};

export default defineConfig({
  site: 'https://docs.masonlab.one',
  redirects,
  integrations: [
    // Must come before Starlight so it sees the mermaid code fences first.
    mermaid({
      theme: 'default',
      autoTheme: true,
      enableLog: false,
      mermaidConfig: {
        fontFamily: 'Lato, ui-sans-serif, system-ui, sans-serif',
        themeVariables: { fontSize: '15px' },
        // Draw diagrams at their natural size; the page scrolls a wide one sideways instead of shrinking its text.
        flowchart: { useMaxWidth: false, htmlLabels: true, padding: 12 },
        sequence: { useMaxWidth: false, actorFontSize: 15, messageFontSize: 15, noteFontSize: 14, mirrorActors: false },
        state: { useMaxWidth: false },
        class: { useMaxWidth: false },
      },
    }),
    starlight({
      title: 'MasonLab',
      description: 'Open-source .NET, Angular and Flutter packages from MasonLab.',
      head: [{ tag: 'script', attrs: { src: '/diagram-zoom.js', defer: true } }],
      logo: { src: './src/assets/logo-mark.svg', alt: 'MasonLab' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: `https://github.com/${org}` }],
      customCss: ['./src/styles/site.css'],
      lastUpdated: false,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      components: {
        // One package at a time in the sidebar, with a package switcher on top.
        Sidebar: './src/components/Sidebar.astro',
        // Breadcrumb above every page title.
        PageTitle: './src/components/PageTitle.astro',
      },
      // Code blocks with the MasonLab corner radius and without the fake terminal window frame.
      expressiveCode: {
        styleOverrides: { borderRadius: '8px', codeFontSize: '0.875rem' },
        defaultProps: { frame: 'none' },
      },
      sidebar: [
        { label: 'All packages', link: '/packages/' },
        ...packages.map((pkg) => ({
          label: pkg.title,
          items: (groups[pkg.id] ?? [{ label: 'Get started', items: [{ slug: `packages/${pkg.id}`, label: 'Overview' }] }]).map(
            (/** @type {{label: string, items: {slug: string, label: string}[]}} */ g) => ({ label: g.label, items: g.items }),
          ),
        })),
      ],
    }),
  ],
});
