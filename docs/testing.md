# Testing & QA Guide

Audience: **Testers and QA engineers**.

## Automated QA Gate

Run the complete quality gate with a single command:

```sh
npm run qa
```

`scripts/qa.mjs` executes the following checks in order and stops on any failure:

1. **Type checking:** `astro check && tsc --noEmit`
2. **JS/TS/Astro linting:** `eslint .` (includes `eslint-plugin-jsx-a11y` accessibility rules)
3. **CSS linting:** `stylelint "src/**/*.css"`
4. **Formatting:** `prettier --check .`
5. **Unit & DOM tests with coverage:** `vitest run --coverage` (enforces ≥ 80% statements, branches, functions, and lines across `src/lib/**/*.ts`)
6. **Offline fixture build:** Generates `public/data/` from `tests/fixtures/sample-epg.xml` and runs `astro build`

## Test Suite & Offline Fixture

All automated tests run offline using `happy-dom` and `tests/fixtures/sample-epg.xml`, which includes:

- Multi-day broadcasts (including _Peter Rabbit_ on CBeebies)
- GMT (`+0000`) and BST (`+0100`) timestamps crossing midnight
- `xmltv_ns` and `onscreen` episode numbers, plus broadcasts with missing optional metadata
- UK radio channels (`BBC Radio 1`, `Classic FM`, `talkSPORT`, `Absolute Radio`) and music TV (`4Music`) to verify conservative radio exclusion

## Manual & Accessibility Checklist

When verifying UI changes in a browser (`npm run fetch-epg` then `npm run preview`):

- [ ] **First visit:** Search for a programme (e.g. _Peter Rabbit_); verify matching episodes appear for **Today** with 12-hour `am`/`pm` times.
- [ ] **Persistence:** Reload the page; confirm the last programme and selected channels are restored, while the day selector resets to **Today**.
- [ ] **Channel narrowing:** Select one or more channels; confirm the programme dropdown narrows to programmes on those channels and chips can be removed individually or via **Clear all**.
- [ ] **All days view:** Select **All days**; confirm episodes are grouped chronologically under date headings (`Yesterday`, `Today`, `Tomorrow`, etc.).
- [ ] **Keyboard navigation:** Navigate programme combobox (`Tab`, `ArrowDown`, `ArrowUp`, `Enter`, `Escape`), channel checkboxes, day tabs, and clear buttons using only the keyboard.
- [ ] **Responsive & theme:** Check mobile (`~375px`) and desktop (`~1280px`) viewports in both light and dark OS themes.
