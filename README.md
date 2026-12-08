# What's On Where

A fast, static website for checking upcoming episodes of UK terrestrial Freeview television programmes. Built with [Astro](https://astro.build/) and powered by [dp247/Freeview-EPG](https://github.com/dp247/Freeview-EPG).

![Promotional banner for WhatsOnWhere, a free, open-source UK Freeview TV guide. Features bold navy and blue branding, a TV icon displaying the Union Jack, and a preview of the programme-search interface with search, channel filters, day selection and programme listings. Includes links to whatsonwhere.pomeroy.me and the GitHub repository, robpomeroy/whatsonwhere.](images/What’s_On_Where_Banner.jpg)

## Features

- **Searchable programme selector** with the last selected programme memorised between visits.
- **Searchable multi-select channel filter** (with digital radio stations excluded) that narrows programme search and is memorised between visits.
- **Day selector** covering all available dates (`Yesterday`, `Today`, `Tomorrow`, plus day names) and an **All days** view, always defaulting to **Today** on each visit.
- **12-hour am/pm UK times** (`Europe/London`), episode titles, series/episode numbers, descriptions, and lazy-loaded artwork.
- **Zero server runtime** — pre-indexed static JSON + Astro HTML/CSS/JS, ready for daily `rsync` publishing.

## Quick Start

```sh
npm install
cp .env.example .env
npm run fetch-epg
npm run dev
```

To build the static site into `dist/`:

```sh
npm run update-site
```

## Available Scripts

| Script                | Description                                                              |
| :-------------------- | :----------------------------------------------------------------------- |
| `npm run dev`         | Start the local Astro development server                                 |
| `npm run fetch-epg`   | Download `epg.xml` and generate `public/data/` JSON files                |
| `npm run build`       | Build the static Astro site into `dist/`                                 |
| `npm run update-site` | Run `fetch-epg` followed by `build`                                      |
| `npm run qa`          | Run the full QA quality gate (types, lint, format, tests, fixture build) |
| `npm run preview`     | Preview the built `dist/` site locally                                   |

## Deployment Overview

- **Site shell (`dist/` excluding `data/`):** Deployed from your dev machine via `scripts/deploy-site.ps1` (Windows) or `scripts/deploy-site.sh` (Linux/macOS) when code changes.
- **Daily EPG data (`data/`):** Updated daily from your Synology NAS via `npm ci --omit=dev` and `scripts/daily-update.sh` (pure JavaScript, no native binaries).

See [Deployment](docs/deployment.md) for full setup instructions.

## Documentation

- [Architecture](docs/architecture.md) — for system architects and designers
- [Development](docs/development.md) — for developers and programmers
- [Testing](docs/testing.md) — for testers and QA
- [Deployment](docs/deployment.md) — for administrators and installers (including Synology NAS)

## Licence

GNU General Public Licence v3.0 — see [LICENCE](LICENCE).
