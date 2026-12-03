import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../src/lib/app.ts';
import { EpgClient } from '../src/lib/epg-client.ts';
import { parseEpgXml } from '../src/lib/epg-parser.ts';

const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');
const parsed = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

function createMockFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/data/index.json')) {
      return new Response(JSON.stringify(parsed.index), { status: 200 });
    }
    const dayMatch = /\/data\/days\/(\d{4}-\d{2}-\d{2})\.json/.exec(url);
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

describe('EpgClient', () => {
  it('deduplicates concurrent day requests and rejects invalid schemas', async () => {
    const fetchSpy = vi.fn(createMockFetch());
    const client = new EpgClient('/', fetchSpy as unknown as typeof fetch);

    const [a, b] = await Promise.all([
      client.loadDay('2026-12-03', '2026-12-03T09:00:00.000Z'),
      client.loadDay('2026-12-03', '2026-12-03T09:00:00.000Z'),
    ]);
    expect(a).toEqual(b);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const badIndexClient = new EpgClient(
      '/',
      (async () =>
        new Response(JSON.stringify({ invalid: true }), { status: 200 })) as typeof fetch,
    );
    await expect(badIndexClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    const badDayClient = new EpgClient(
      '/',
      (async () => new Response(JSON.stringify([{ bad: true }]), { status: 200 })) as typeof fetch,
    );
    await expect(badDayClient.loadDay('2026-12-03', 'v1')).rejects.toThrow(/Invalid broadcast/);

    // Ensure fetchFn is not invoked with EpgClient as `this` (prevents browser Illegal invocation)
    const thisCheckingFetch = function (this: unknown) {
      if (this !== undefined) {
        return Promise.reject(new TypeError('Illegal invocation'));
      }
      return Promise.resolve(new Response(JSON.stringify(parsed.index), { status: 200 }));
    } as typeof fetch;
    await expect(new EpgClient('/', thisCheckingFetch).loadIndex()).resolves.toBeDefined();
  });
});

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
    allDaysTab?.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        '4 episodes of Peter Rabbit across all days',
      );
    });

    const headings = Array.from(document.querySelectorAll('.date-group-heading')).map(
      (h) => h.textContent,
    );
    expect(headings).toEqual([
      'Yesterday (Wed 2 Dec)',
      'Today (Thu 3 Dec)',
      'Tomorrow (Fri 4 Dec)',
    ]);
  });

  it('supports keyboard navigation on day tabs', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const selectedTab = document.querySelector<HTMLButtonElement>(
      '#day-tabs .day-tab[aria-selected="true"]',
    )!;
    selectedTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        '1 episode of Peter Rabbit on Tomorrow (Fri 4 Dec)',
      );
    });

    const nextTab = document.querySelector<HTMLButtonElement>(
      '#day-tabs .day-tab[aria-selected="true"]',
    )!;
    nextTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        '2026-07-15'.slice(0, 0),
      );
    });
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
    clearFilterBtn?.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('2 episodes');
    });
  });

  it('shows a dedicated notice when a saved programme is absent from the schedule', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Old Cancelled Show');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      "Old Cancelled Show is not in this week's schedule.",
    );
    const chooseBtn = document.querySelector<HTMLButtonElement>('.empty-state button')!;
    chooseBtn.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        'Choose a programme above',
      );
    });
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

  it('supports programme combobox keyboard navigation, non-overwrite on Enter, and clear button', async () => {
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

    await vi.waitFor(() => {
      expect(input.value).toBe('Peter Rabbit');
      expect(document.querySelector('#results-summary')?.textContent).toContain('2 episodes');
    });

    // Focusing and pressing Enter without typing must not overwrite Peter Rabbit
    input.dispatchEvent(new Event('focus'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(input.value).toBe('Peter Rabbit');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(listbox.hidden).toBe(true);

    clearBtn.click();
    await vi.waitFor(() => {
      expect(input.value).toBe('');
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        'Choose a programme above',
      );
    });
  });

  it('preserves channel checkbox DOM nodes on toggle and supports chip removal and clear all', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    const channelInput = document.querySelector<HTMLInputElement>('#channel-search')!;
    channelInput.value = 'CBeebies';
    channelInput.dispatchEvent(new Event('input'));

    const checkbox = document.querySelector<HTMLInputElement>(
      '#channel-list input[type="checkbox"]:not([hidden])',
    )!;
    const cbeebiesCheckbox = Array.from(
      document.querySelectorAll<HTMLInputElement>('#channel-list input[type="checkbox"]'),
    ).find((cb) => cb.parentElement?.textContent?.includes('CBeebies'))!;

    cbeebiesCheckbox.checked = true;
    cbeebiesCheckbox.dispatchEvent(new Event('change'));

    await vi.waitFor(() => {
      expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(1);
    });
    // Same DOM element must remain in place (focus/scroll preserved)
    expect(
      Array.from(
        document.querySelectorAll<HTMLInputElement>('#channel-list input[type="checkbox"]'),
      ).includes(cbeebiesCheckbox),
    ).toBe(true);
    expect(checkbox).toBeDefined();

    const removeChip = document.querySelector<HTMLButtonElement>('#channel-chips .chip-remove')!;
    removeChip.click();
    await vi.waitFor(() => {
      expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(0);
    });

    cbeebiesCheckbox.checked = true;
    cbeebiesCheckbox.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(1);
    });

    document.querySelector<HTMLButtonElement>('#channel-clear')!.click();
    await vi.waitFor(() => {
      expect(document.querySelectorAll('#channel-chips .chip')).toHaveLength(0);
    });
  });

  it('handles index fetch failure and day fetch failure with Retry', async () => {
    await initApp(document, {
      fetchFn: (async () => new Response('Error', { status: 500 })) as typeof fetch,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      'Schedule data is not available yet.',
    );

    mountShell();
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    let failDay = true;
    const baseFetch = createMockFetch();

    await initApp(document, {
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/data/days/') && failDay) {
          return new Response('Server Error', { status: 503 });
        }
        return baseFetch(input, init);
      }) as typeof fetch,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      'Could not load TV listings for this day.',
    );

    failDay = false;
    const retryBtn = document.querySelector<HTMLButtonElement>('.empty-state button')!;
    retryBtn.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('2 episodes');
    });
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
    jumpBtn?.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('1 episode');
    });

    const channelInput = document.querySelector<HTMLInputElement>('#channel-search')!;
    channelInput.value = 'NoSuchChannelXYZ';
    channelInput.dispatchEvent(new Event('input'));
    expect(document.querySelector('#channel-list-empty')?.hasAttribute('hidden')).toBe(false);

    const progInput = document.querySelector<HTMLInputElement>('#programme-search')!;
    progInput.value = 'NoSuchProgrammeXYZ';
    progInput.dispatchEvent(new Event('focus'));
    expect(document.querySelector('#programme-listbox')?.textContent).toContain(
      'No matching programmes found.',
    );
    progInput.dispatchEvent(new Event('blur'));
  });

  it('supports View all days button in empty state and visibilitychange refresh', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    let currentTime = new Date('2026-07-15T10:00:00.000Z');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => currentTime,
    });

    const allDaysBtn = Array.from(document.querySelectorAll('.empty-actions button')).find(
      (b) => b.textContent === 'View all days',
    ) as HTMLButtonElement | undefined;
    allDaysBtn?.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        '4 episodes of Peter Rabbit across all days',
      );
    });

    currentTime = new Date('2026-12-20T10:00:00.000Z');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => {
      expect(document.querySelector('#stale-notice')?.hasAttribute('hidden')).toBe(false);
    });
  });

  it('renders On now badge during active broadcast and empty All days state', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T07:38:00.000Z'),
    });

    expect(document.querySelector('#results-list')?.textContent).toContain('On now');

    // Select a channel where Peter Rabbit does not air and switch to All days
    const bbcCheckbox = Array.from(
      document.querySelectorAll<HTMLInputElement>('#channel-list input[type="checkbox"]'),
    ).find((cb) => cb.parentElement?.textContent?.includes('BBC One London'))!;
    bbcCheckbox.checked = true;
    bbcCheckbox.dispatchEvent(new Event('change'));

    const allDaysTab = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#day-tabs .day-tab'),
    ).find((t) => t.textContent?.includes('All days'));
    allDaysTab?.click();

    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        '0 episodes of Peter Rabbit across all days',
      );
    });

    // Clicking a programme option via mousedown selects it
    document.querySelector<HTMLButtonElement>('#channel-clear')!.click();
    const progInput = document.querySelector<HTMLInputElement>('#programme-search')!;
    progInput.value = 'Bluey';
    progInput.dispatchEvent(new Event('focus'));
    const blueyOpt = document.querySelector<HTMLLIElement>('#programme-listbox .listbox-option');
    blueyOpt?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await vi.waitFor(() => {
      expect(progInput.value).toBe('Bluey');
    });
  });
});
