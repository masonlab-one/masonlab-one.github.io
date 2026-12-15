// One entry per package. The site's home page, package pages and docs import all read this list.
// `id` is both the GitHub repository name under masonlab-one and the URL segment under /packages/.

export const org = 'masonlab-one';

/** @typedef {{ name: string, url: string }} Registry */

export const packages = [
  {
    id: 'subscriptions',
    title: 'MasonLab.Subscriptions',
    tagline: 'A subscription billing engine for .NET that does no I/O: trials, grace periods, upgrades, downgrades and renewals.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.Subscriptions',
    registries: [
      { name: 'MasonLab.Subscriptions', url: 'https://www.nuget.org/packages/MasonLab.Subscriptions' },
      { name: 'MasonLab.Subscriptions.EntityFrameworkCore', url: 'https://www.nuget.org/packages/MasonLab.Subscriptions.EntityFrameworkCore' },
      { name: 'MasonLab.Subscriptions.Polar', url: 'https://www.nuget.org/packages/MasonLab.Subscriptions.Polar' },
    ],
  },
  {
    id: 'fbr-invoicing',
    title: 'FBR Digital Invoicing SDK',
    tagline: "Send invoices to Pakistan's FBR Digital Invoicing API in real time, without an integration vendor.",
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.Fbr.DigitalInvoicing',
    registries: [
      { name: 'MasonLab.Fbr.DigitalInvoicing', url: 'https://www.nuget.org/packages/MasonLab.Fbr.DigitalInvoicing' },
      { name: 'MasonLab.Fbr.DigitalInvoicing.Qr', url: 'https://www.nuget.org/packages/MasonLab.Fbr.DigitalInvoicing.Qr' },
      { name: 'MasonLab.Fbr.DigitalInvoicing.Testing', url: 'https://www.nuget.org/packages/MasonLab.Fbr.DigitalInvoicing.Testing' },
    ],
  },
  {
    id: 'design-tokens',
    title: 'MasonLab.DesignTokens',
    tagline: 'One tokens.json for your brand, and every theme file generated from it: CSS, Tailwind, SCSS, C#, XAML, Flutter, Android, iOS and more.',
    ecosystem: 'CLI and .NET',
    install: 'dotnet tool install --global MasonLab.DesignTokens.Tool',
    download: true,
    registries: [
      { name: 'MasonLab.DesignTokens.Tool', url: 'https://www.nuget.org/packages/MasonLab.DesignTokens.Tool' },
      { name: 'MasonLab.DesignTokens', url: 'https://www.nuget.org/packages/MasonLab.DesignTokens' },
    ],
  },
  {
    id: 'postgres-search',
    title: 'MasonLab.PostgresSearch',
    tagline: 'Search-box search for EF Core on PostgreSQL that works for Urdu and Arabic as well as English, with no search server.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.PostgresSearch',
    registries: [{ name: 'MasonLab.PostgresSearch', url: 'https://www.nuget.org/packages/MasonLab.PostgresSearch' }],
  },
  {
    id: 'globalization',
    title: 'MasonLab.Globalization',
    tagline: 'Format amounts and dates the way each customer chose, with the tools .NET already has.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.Globalization',
    registries: [{ name: 'MasonLab.Globalization', url: 'https://www.nuget.org/packages/MasonLab.Globalization' }],
  },
  {
    id: 'standins',
    title: 'MasonLab.StandIns',
    tagline: 'Stop a .NET app from going to production with its development fallbacks still in place.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.StandIns',
    registries: [{ name: 'MasonLab.StandIns', url: 'https://www.nuget.org/packages/MasonLab.StandIns' }],
  },
  {
    id: 'shared-kernel',
    title: 'MasonLab.SharedKernel',
    tagline: 'Base entity types and domain events for .NET domain models, shared by every MasonLab package that has entities.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.SharedKernel',
    registries: [{ name: 'MasonLab.SharedKernel', url: 'https://www.nuget.org/packages/MasonLab.SharedKernel' }],
  },
  {
    id: 'commandline',
    title: 'MasonLab.CommandLine',
    tagline: 'Small helpers for System.CommandLine 3, the parser that keeps working under Native AOT.',
    ecosystem: '.NET',
    install: 'dotnet add package MasonLab.CommandLine',
    registries: [{ name: 'MasonLab.CommandLine', url: 'https://www.nuget.org/packages/MasonLab.CommandLine' }],
  },
  {
    id: 'ng-problem-details',
    title: '@masonlab/ng-problem-details',
    tagline: 'One typed error for every failed HTTP call in an Angular app, read from RFC 9457 problem details.',
    ecosystem: 'Angular',
    install: 'npm install @masonlab/ng-problem-details',
    registries: [{ name: '@masonlab/ng-problem-details', url: 'https://www.npmjs.com/package/@masonlab/ng-problem-details' }],
  },
  {
    id: 'golden-grid',
    title: 'golden_grid',
    tagline: 'One call draws a Flutter widget as a golden matrix: every device, light and dark, LTR and RTL, in one image.',
    ecosystem: 'Flutter',
    install: 'flutter pub add --dev golden_grid',
    registries: [{ name: 'golden_grid', url: 'https://pub.dev/packages/golden_grid' }],
  },
];

export const repoUrl = (id) => `https://github.com/${org}/${id}`;

export const registryLabel = (url) =>
  url.includes('nuget.org') ? 'NuGet' : url.includes('npmjs.com') ? 'npm' : url.includes('pub.dev') ? 'pub.dev' : 'Registry';

// The signed apt/dnf repository that the design-tokens release workflow keeps on that repository's gh-pages branch.
// GitHub serves every project Pages site of the org under this site's custom domain. Change this together with
// packaging/linux-repo in masonlab-one/design-tokens.
export const designTokensLinuxRepo = 'https://docs.masonlab.one/design-tokens';
