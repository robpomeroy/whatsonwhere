import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../src/lib/app.ts';
import { parseEpgXml } from '../src/lib/epg-parser.ts';

const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');
const parsed = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

function createMockFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/data/index.json')) {
      return new Response(JSON.stringify(parsed.index), { status: 200 });
    }
    const dayMatch = /\/data\/days\/(\d{4}-\d{2}-\d{2})\.json$/.exec(url);
    if (dayMatch?.[1]) {
      const records = parsed.days[dayMatch[1]] ?? [];
      return new Response(JSON.stringify(records), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;
}

function mountShell(): void {
  document.body.innerHTML = `
    <main id="main-content">
      <p id="programme-filter-hint"></p>
      <input id="programme-search" type="search" />
      <button id="programme-clear" type="button" hidden>Clear</button>
      <ul id="programme-listbox" role="listbox" hidden></ul>

      <input id="channel-search" type="search" />
      <button id="channel-clear" type="button" hidden>Clear all</button>
      <div id="channel-chips"></div>
      <div id="channel-list"></div>

      <div id="day-tabs" role="tablist"></div>

      <p id="stale-notice" hidden></p>
      <p id="results-summary"></p>
      <div id="results-list"></div>
    </main>
    <footer><span id="schedule-updated"></span></footer>
  `;
}

describe('initApp UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mountShell();
  });

  it('restores saved programme and channels, defaults to Today, and renders 12-hour am/pm times', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    window.localStorage.setItem('whatsonwhere:channels', JSON.stringify(['cbeebies.uk']));

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const summary = document.querySelector('#results-summary')?.textContent;
    expect(summary).toContain('2 episodes of Peter Rabbit on Today (Thu 3 Dec)');

    const text = document.querySelector('#results-list')?.textContent ?? '';
    expect(text).toContain('7:35 am – 7:45 am');
    expect(text).toContain('4:30 pm – 4:45 pm');
    expect(text).toContain('S2 E6 · The Tale of the Greedy Fox');
    expect(text).toContain('Finished');

    const chips = document.querySelectorAll('#channel-chips .chip');
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent).toContain('CBeebies');
  });

  it('switches to All days and groups broadcasts by date', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('#day-tabs .day-tab'));
    const allDaysTab = tabs.find((t) => t.textContent?.includes('All days'));
    expect(allDaysTab).toBeDefined();
    allDaysTab?.click();

    await new Promise((r) => setTimeout(r, 10));

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      '4 episodes of Peter Rabbit across all days',
    );
    const headings = Array.from(document.querySelectorAll('.date-group-heading')).map(
      (h) => h.textContent,
    );
    expect(headings).toEqual([
      'Yesterday (Wed 2 Dec)',
      'Today (Thu 3 Dec)',
      'Tomorrow (Fri 4 Dec)',
    ]);
  });

  it('shows empty state with quick actions when channel filter excludes all episodes', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    window.localStorage.setItem('whatsonwhere:channels', JSON.stringify(['bbc1-london.uk']));

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain('0 episodes');
    const clearFilterBtn = Array.from(document.querySelectorAll('.empty-actions button')).find(
      (b) => b.textContent === 'Clear channel filter',
    ) as HTMLButtonElement | undefined;
    expect(clearFilterBtn).toBeDefined();
    clearFilterBtn?.click();

    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelector('#results-summary')?.textContent).toContain('2 episodes');
  });

  it('shows a stale-schedule notice when today is outside the dataset', async () => {
    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });

    const notice = document.querySelector<HTMLElement>('#stale-notice');
    expect(notice?.hidden).toBe(false);
    expect(notice?.textContent).toContain("Today's date is not in this schedule");
  });

  it('supports programme combobox keyboard navigation, selection, and clear button', async () => {
    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const input = document.querySelector<HTMLInputElement>('#programme-search')!;
    const listbox = document.querySelector<HTMLUListElement>('#programme-listbox')!;
    const clearBtn = document.querySelector<HTMLButtonElement>('#programme-clear')!;

    input.dispatchEvent(new Event('focus'));
    expect(listbox.hidden).toBe(false);

    input.value = 'Peter';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    await new Promise((r) => setTimeout(r, 10));
    expect(input.value).toBe('Peter Rabbit');
    expect(document.querySelector('#results-summary')?.textContent).toContain('2 episodes');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(listbox.hidden).toBe(true);

    clearBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(input.value).toBe('');
    expect(document.querySelector('#results-summary')?.textContent).toContain(
      'Choose a programme above',
    );
  });

  it('supports channel search, checkbox toggle, chip removal, and clear all', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const channelInput = document.querySelector<HTMLInputElement>('#channel-search')!;
    channelInput.value = 'CBeebies';
    channelInput.dispatchEvent(new Event('input'));

    const checkbox = document.querySelector<HTMLInputElement>(
      '#channel-list input[type="checkbox"]',
    )!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 10));

    expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(1);

    const removeChip = document.querySelector<HTMLButtonElement>('#channel-chips .chip-remove')!;
    removeChip.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(0);

    const cbAgain = document.querySelector<HTMLInputElement>(
      '#channel-list input[type="checkbox"]',
    )!;
    cbAgain.checked = true;
    cbAgain.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 10));

    document.querySelector<HTMLButtonElement>('#channel-clear')!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(0);
  });

  it('handles index fetch failure gracefully', async () => {
    await initApp(document, {
      fetchFn: (async () => new Response('Error', { status: 500 })) as typeof fetch,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      'Schedule data is not available yet.',
    );
  });

  it('supports empty-state Jump to and View all days buttons plus empty search states', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-07-15T10:00:00.000Z'),
    });

    const jumpBtn = Array.from(document.querySelectorAll('.empty-actions button')).find((b) =>
      b.textContent?.startsWith('Jump to '),
    ) as HTMLButtonElement | undefined;
    expect(jumpBtn).toBeDefined();
    jumpBtn?.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelector('#results-summary')?.textContent).toContain('1 episode');

    const channelInput = document.querySelector<HTMLInputElement>('#channel-search')!;
    channelInput.value = 'NoSuchChannelXYZ';
    channelInput.dispatchEvent(new Event('input'));
    expect(document.querySelector('#channel-list')?.textContent).toContain(
      'No channels match your search.',
    );

    const progInput = document.querySelector<HTMLInputElement>('#programme-search')!;
    progInput.value = 'NoSuchProgrammeXYZ';
    progInput.dispatchEvent(new Event('focus'));
    expect(document.querySelector('#programme-listbox')?.textContent).toContain(
      'No matching programmes found.',
    );
    progInput.dispatchEvent(new Event('blur'));
  });
});
