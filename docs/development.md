# Development Guide

Audience: **Developers and programmers**.

## Prerequisites

- **Node.js** `>= 22.0.0` (uses native TypeScript type stripping for `scripts/fetch-epg.mjs`)
- **npm** `>= 10`
- **Git**

## Local Setup

```sh
git clone <repository-url>
cd whatsonwhere
npm install
cp .env.example .env
```

`npm install` automatically runs `npm run prepare`, which sets `git config core.hooksPath .githooks` so the pre-commit QA gate runs before every commit.

To populate local EPG data quickly without network access, use the test fixture:

```sh
npm run fetch-epg -- --input tests/fixtures/sample-epg.xml
npm run dev
```

## Project Structure

- `src/layouts/Layout.astro` — Base HTML5 document shell and `<meta name="color-scheme">`.
- `src/pages/index.astro` — Main application markup and client entrypoint.
- `src/styles/main.css` — Design tokens, light/dark theme, responsive layout, and container-query cards.
- `src/lib/types.ts` — Shared TypeScript interfaces for the EPG JSON schema.
- `src/lib/dates.ts` — XMLTV timestamp parsing, `Europe/London` date keys, and 12-hour `am`/`pm` formatting.
- `src/lib/epg-parser.ts` — XMLTV parser, conservative radio exclusion, and episode number formatting.
- `src/lib/storage.ts` — Safe `localStorage` persistence for programme and channel selections.
- `src/lib/filter.ts` — Ranked programme search, channel filtering, and broadcast status helpers.
- `src/lib/app.ts` — Client-side DOM controller (`initApp`).
- `scripts/fetch-epg.mjs` — Cross-platform EPG fetcher and atomic `public/data/` writer.
- `scripts/qa.mjs` — Cross-platform QA quality gate runner.
- `scripts/daily-update.sh` / `scripts/daily-update.ps1` — Daily fetch, build, and `rsync` wrappers.

## Coding Conventions & Workflow

- **Language:** British English in UI copy, comments, and documentation.
- **Formatting:** Prettier + EditorConfig (2 spaces, LF line endings, single quotes).
- **TDD:** Write or update Vitest unit/DOM tests in `tests/` before implementing changes, maintaining **≥ 80%** coverage across `src/lib/`.
- **QA Gate:** Always run `npm run qa` before committing. Commits are blocked by `.githooks/pre-commit` if any check fails.
