# Architecture

Audience: **System architects and designers**.

## System Overview

**What's On Where** is a purely static web application. A scheduled daily build fetches the upstream XMLTV guide from `dp247/Freeview-EPG`, transforms it into compact pre-indexed JSON files, and builds the Astro site into `dist/` for deployment to any static web server.

```text
Freeview-EPG (epg.xml)
  │
  ▼  scripts/fetch-epg.mjs (Node.js)
public/data/
  ├── index.json
  └── days/YYYY-MM-DD.json
  │
  ▼  astro build
dist/ (HTML, CSS, JS, JSON)
  │
  ▼  rsync over SSH (scripts/daily-update.sh)
Static Web Host (e.g. https://whatsonwhere.pomeroy.me)
```

## Static JSON Data Schema

Parsing tens of megabytes of raw XMLTV in the browser would be slow on mobile devices. Instead, `src/lib/epg-parser.ts` produces:

### `public/data/index.json`

- `generatedAt`: ISO 8601 UTC timestamp of when the data was built.
- `dates`: Sorted array of UK local calendar dates (`YYYY-MM-DD`).
- `channels`: Sorted array of `{ id, name, icon? }` (TV channels only).
- `programmes`: Sorted array of `{ title, channels: number[], dates: number[] }`, where `channels` and `dates` store indices into the top-level arrays.

### `public/data/days/YYYY-MM-DD.json`

Array of chronologically sorted broadcast records for that UK local date:

```json
{
  "p": 12,
  "c": 3,
  "start": "2026-12-03T07:35:00.000Z",
  "stop": "2026-12-03T07:45:00.000Z",
  "subTitle": "The Tale of the Greedy Fox",
  "desc": "Mr Tod tries to catch Peter and Lily...",
  "episode": "S2 E6",
  "icon": "https://..."
}
```

## Key Design Decisions

- **UK Timezone (`Europe/London`):** All XMLTV timestamps (including `+0000` GMT and `+0100` BST offsets) are normalised to UTC ISO strings at build time, then grouped into UK local calendar dates and formatted in 12-hour `am`/`pm` time via `Intl.DateTimeFormat`.
- **Conservative Radio Exclusion:** `isRadioChannel()` in `src/lib/epg-parser.ts` filters out known UK Freeview radio stations (e.g. BBC Radio, Classic FM, talkSPORT, Absolute Radio) while explicitly preserving TV channels (including music TV such as `4Music`).
- **Persistence:** Only the selected programme title and selected channel IDs are persisted in `localStorage`. The selected day is never memorised and always defaults to **Today** (falling back to the earliest available date if the schedule is stale).
- **Modern Web Guidance & Browser Support:** Targets **Baseline Widely Available** features without polyfills. Uses `color-scheme: light dark` with `prefers-color-scheme` fallbacks and progressive `light-dark()` enhancement, CSS `@container` queries with `:has(> img)` for responsive cards, and native semantic HTML with ARIA combobox/tablist roles.

## Potential Future Improvements

- **URL query parameters:** Deep-linking via query parameters (e.g. `?programme=Peter+Rabbit`) alongside `localStorage` persistence for bookmarking and sharing.
