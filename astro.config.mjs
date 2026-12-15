// @ts-check
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import mermaid from 'astro-mermaid';
import { org, packages } from './src/data/packages.mjs';

export default defineConfig({
  site: 'https://docs.masonlab.one',
  integrations: [
    // Must come before Starlight so it sees the mermaid code fences first.
    mermaid({ theme: 'default', autoTheme: true }),
    starlight({
      title: 'MasonLab',
      description: 'Open-source .NET, Angular and Flutter packages from MasonLab.',
      logo: { src: './src/assets/logo-mark.svg', alt: 'MasonLab' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: `https://github.com/${org}` }],
      customCss: ['./src/styles/site.css'],
      // Code blocks with the MasonLab corner radius and without the fake terminal window frame.
      expressiveCode: {
        styleOverrides: { borderRadius: '6px' },
        defaultProps: { frame: 'none' },
      },
      lastUpdated: false,
      sidebar: [
        { label: 'All packages', link: '/packages/' },
        ...packages.map((pkg) => ({
          label: pkg.title,
          collapsed: true,
          items: [{ autogenerate: { directory: `packages/${pkg.id}` } }],
        })),
      ],
    }),
  ],
});
