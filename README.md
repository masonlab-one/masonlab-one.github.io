<p align="center"><img src="https://raw.githubusercontent.com/masonlab-one/masonlab-one.github.io/main/src/assets/logo.png" alt="MasonLab" width="96"></p>

# docs.masonlab.one

[![site](https://github.com/masonlab-one/masonlab-one.github.io/actions/workflows/site.yml/badge.svg?branch=main)](https://github.com/masonlab-one/masonlab-one.github.io/actions/workflows/site.yml)

The source of [docs.masonlab.one](https://docs.masonlab.one): one page per MasonLab package with its install command, registry
and GitHub links, and its guides, plus the download page for the `design-tokens` command. Built with
[Astro Starlight](https://starlight.astro.build) and served by GitHub Pages.

## Where the docs come from

Guides are written once, in each package repository's `docs/` folder, and read on GitHub there as well. Before every
build, [`scripts/import-docs.mjs`](https://github.com/masonlab-one/masonlab-one.github.io/blob/main/scripts/import-docs.mjs)
copies each repository's `README.md` and `docs/` into the site and rewrites their links. To change a guide, edit it in
the package repository; the site picks it up on the next build (nightly, on every push here, or on a
`repository_dispatch` event).

The package list (titles, install commands, registry links) is
[`src/data/packages.mjs`](https://github.com/masonlab-one/masonlab-one.github.io/blob/main/src/data/packages.mjs).

## Run it locally

```bash
npm ci
npm run import   # clone the docs and fetch the latest design-tokens release
npm run dev      # http://localhost:4321
```

`DOCS_SOURCE=../ npm run import` reads local checkouts (`../<repository>/docs`) instead of cloning.

## Paths

Package pages live under `/packages/<repository>/`. Never add a top-level path named after a MasonLab repository: GitHub
serves that repository's own Pages site there (for example the design-tokens apt and dnf repository at
`/design-tokens/`).

## Licence

The site's code is licensed under either of [MIT](https://github.com/masonlab-one/masonlab-one.github.io/blob/main/LICENSE-MIT)
or [Apache-2.0](https://github.com/masonlab-one/masonlab-one.github.io/blob/main/LICENSE-APACHE), at your option. Package
documentation keeps its own repository's licence. The MasonLab name and logo are not licensed.
