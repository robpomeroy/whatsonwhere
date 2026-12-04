import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppController, type AppOptions, initApp } from '../src/lib/app.ts';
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

      <section id="results-panel" role="tabpanel">
        <p id="stale-notice" hidden></p>
        <p id="results-summary"></p>
        <div id="results-list"></div>
      </section>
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

    const shallowBadIndexClient = new EpgClient(
      '/',
      (async () =>
        new Response(
          JSON.stringify({
            generatedAt: '2026-12-03T09:00:00.000Z',
            dates: ['2026-12-03'],
            channels: [{}],
            programmes: [],
          }),
          { status: 200 },
        )) as typeof fetch,
    );
    await expect(shallowBadIndexClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    const badProgTypesClient = new EpgClient(
      '/',
      (async () =>
        new Response(
          JSON.stringify({
            generatedAt: '2026-12-03T09:00:00.000Z',
            dates: ['2026-12-03'],
            channels: [{ id: 'c1', name: 'C1' }],
            programmes: [{ title: 'Show', channels: ['bad'], dates: [0] }],
          }),
          { status: 200 },
        )) as typeof fetch,
    );
    await expect(badProgTypesClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    const badChannelDatesClient = new EpgClient(
      '/',
      (async () =>
        new Response(
          JSON.stringify({
            generatedAt: '2026-12-03T09:00:00.000Z',
            dates: ['2026-12-03'],
            channels: [{ id: 'c1', name: 'C1' }],
            programmes: [
              { title: 'Show', channels: [0], dates: [0], channelDates: { 0: ['bad'] } },
            ],
          }),
          { status: 200 },
        )) as typeof fetch,
    );
    await expect(badChannelDatesClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    const arrayChannelDatesClient = new EpgClient(
      '/',
      (async () =>
        new Response(
          JSON.stringify({
            generatedAt: '2026-12-03T09:00:00.000Z',
            dates: ['2026-12-03'],
            channels: [{ id: 'c1', name: 'C1' }],
            programmes: [{ title: 'Show', channels: [0], dates: [0], channelDates: [] }],
          }),
          { status: 200 },
        )) as typeof fetch,
    );
    await expect(arrayChannelDatesClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    // Cache-epoch safety: in-flight loadDay before clearCache() must not poison cache for new epoch
    let releaseOldDay!: (res: Response) => void;
    const epochClient = new EpgClient('/', ((input: RequestInfo | URL) => {
      if (String(input).includes('v1')) {
        return new Promise<Response>((resolve) => {
          releaseOldDay = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify(parsed.days['2026-12-03'] ?? []), { status: 200 }),
      );
    }) as typeof fetch);

    const oldPromise = epochClient.loadDay('2026-12-03', 'v1');
    epochClient.clearCache();
    const newDay = await epochClient.loadDay('2026-12-03', 'v2');
    releaseOldDay(new Response(JSON.stringify([]), { status: 200 }));
    await oldPromise;
    expect(epochClient.getCachedDay('2026-12-03')).toEqual(newDay);
    expect(newDay.length).toBeGreaterThan(0);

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
  const controllers: AppController[] = [];

  async function startApp(options: AppOptions = {}): Promise<AppController> {
    const ctrl = await initApp(document, options);
    controllers.push(ctrl);
    return ctrl;
  }

  beforeEach(() => {
    window.localStorage.clear();
    mountShell();
  });

  afterEach(() => {
    while (controllers.length > 0) {
      controllers.pop()?.destroy();
    }
  });

  it('restores saved programme and channels, defaults to Today, and renders 12-hour am/pm times', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    window.localStorage.setItem('whatsonwhere:channels', JSON.stringify(['cbeebies.uk']));

    await startApp({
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

    // Image error handlers remove broken artwork on both broadcast card and channel logo
    const cardImg = document.querySelector<HTMLImageElement>('.broadcast-card > img');
    expect(cardImg).not.toBeNull();
    cardImg?.dispatchEvent(new Event('error'));
    expect(cardImg?.isConnected).toBe(false);

    const metaLogo = document.querySelector<HTMLImageElement>('.channel-meta .channel-logo');
    expect(metaLogo).not.toBeNull();
    metaLogo?.dispatchEvent(new Event('error'));
    expect(metaLogo?.isConnected).toBe(false);
  });

  it('switches to All days and groups broadcasts by date', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    await startApp({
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

    await startApp({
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
      expect(document.querySelector('#results-summary')?.textContent).toContain('Wed 15 Jul');
      expect(document.querySelector('#results-panel')?.getAttribute('aria-labelledby')).toBe(
        'day-tab-2026-07-15',
      );
    });

    const firstTab = document.querySelector<HTMLButtonElement>(
      '#day-tabs .day-tab[aria-selected="true"]',
    )!;
    firstTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('across all days');
    });

    const endTab = document.querySelector<HTMLButtonElement>(
      '#day-tabs .day-tab[aria-selected="true"]',
    )!;
    endTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    endTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('Tomorrow');
    });
  });

  it('shows empty state with quick actions when channel filter excludes all episodes', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    window.localStorage.setItem('whatsonwhere:channels', JSON.stringify(['bbc1-london.uk']));

    await startApp({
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

    await startApp({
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
    await startApp({
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });

    const notice = document.querySelector<HTMLElement>('#stale-notice');
    expect(notice?.hidden).toBe(false);
    expect(notice?.textContent).toContain("Today's date is not in this schedule");
  });

  it('supports programme combobox keyboard navigation, non-overwrite on Enter, and clear button', async () => {
    await startApp({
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

    // ArrowDown and ArrowUp also open the listbox when closed
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(listbox.hidden).toBe(false);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(listbox.hidden).toBe(false);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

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

    await startApp({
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
    await startApp({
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

    await startApp({
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/data/days/') && failDay) {
          return new Response('Server Error', { status: 503 });
        }
        return baseFetch(input, init);
      }) as typeof fetch,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toBe(
      'Could not load TV listings.',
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

    await startApp({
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

    await startApp({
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

    await startApp({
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

  it('cancels stale out-of-order day fetches, handles image errors, and truncates >80 options', async () => {
    const manyProgrammesIndex = {
      ...parsed.index,
      programmes: Array.from({ length: 85 }, (_, i) => ({
        title: `Show ${String(i).padStart(2, '0')}`,
        channels: [0],
        dates: [0, 1, 2],
      })),
    };
    window.localStorage.setItem('whatsonwhere:programme', 'Show 02');

    let resolveSlowDay!: (res: Response) => void;
    const slowFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/data/index.json')) {
        return new Response(JSON.stringify(manyProgrammesIndex), { status: 200 });
      }
      if (url.includes('2026-12-02')) {
        return new Promise<Response>((resolve) => {
          resolveSlowDay = resolve;
        });
      }
      return new Response(JSON.stringify(parsed.days['2026-12-03'] ?? []), { status: 200 });
    }) as typeof fetch;

    const controller = await initApp(document, {
      fetchFn: slowFetch,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    // Trigger slow day 2026-12-02, then immediately switch to 2026-12-04
    const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('#day-tabs .day-tab'));
    tabs.find((t) => t.id === 'day-tab-2026-12-02')?.click();
    tabs.find((t) => t.id === 'day-tab-2026-12-04')?.click();

    resolveSlowDay(new Response(JSON.stringify(parsed.days['2026-12-02'] ?? []), { status: 200 }));
    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('Tomorrow');
    });

    // Truncation notice when >80 programmes match
    const progInput = document.querySelector<HTMLInputElement>('#programme-search')!;
    progInput.value = '';
    progInput.dispatchEvent(new Event('focus'));
    expect(document.querySelector('#programme-listbox')?.textContent).toContain(
      'Showing first 80 of 85 programmes',
    );

    const chLogo = document.querySelector<HTMLImageElement>('#channel-list .channel-logo');
    chLogo?.dispatchEvent(new Event('error'));
    expect(chLogo?.hidden).toBe(true);

    controller.destroy();
  });

  it('returns noop controller when required DOM elements are missing', async () => {
    const controller = await initApp(document.createElement('div'));
    expect(() => controller.destroy()).not.toThrow();
  });

  it('ignores visibilitychange when hidden and updates stale notice on All days', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    const controller = await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-20T10:00:00.000Z'),
    });

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(document.querySelector('#stale-notice')?.hasAttribute('hidden')).toBe(false);

    controller.destroy();
  });

  it('reloads index and advances selectedDay across midnight on visibilitychange', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    let currentTime = new Date('2026-12-03T23:59:00.000Z');
    let indexVersion = 1;
    const baseFetch = createMockFetch();

    const controller = await initApp(document, {
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/data/index.json')) {
          const updatedIndex = {
            ...parsed.index,
            generatedAt:
              indexVersion === 1 ? '2026-12-03T09:00:00.000Z' : '2026-12-04T06:00:00.000Z',
          };
          return new Response(JSON.stringify(updatedIndex), { status: 200 });
        }
        return baseFetch(input, init);
      }) as typeof fetch,
      now: () => currentTime,
    });

    indexVersion = 2;
    currentTime = new Date('2026-12-04T08:00:00.000Z');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => {
      expect(document.querySelector('#schedule-updated')?.textContent).toContain('4 Dec 2026');
      expect(document.querySelector('#results-summary')?.textContent).toContain(
        'Today (Fri 4 Dec)',
      );
    });

    controller.destroy();
  });

  it('respects pre-aborted AbortSignal and resets expired selectedDay on fresh index reload', async () => {
    const ac = new AbortController();
    ac.abort();
    const abortedCtrl = await startApp({
      fetchFn: createMockFetch(),
      signal: ac.signal,
    });
    expect(() => abortedCtrl.destroy()).not.toThrow();

    const activeAc = new AbortController();
    const sigCtrl = await startApp({
      fetchFn: createMockFetch(),
      signal: activeAc.signal,
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });
    activeAc.abort();
    expect(() => sigCtrl.destroy()).not.toThrow();

    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    let currentTime = new Date('2026-12-03T10:00:00.000Z');
    let phase = 1;
    const baseFetch = createMockFetch();

    const ctrl = await initApp(document, {
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/data/index.json')) {
          if (phase === 1) {
            return new Response(JSON.stringify(parsed.index), { status: 200 });
          }
          return new Response(
            JSON.stringify({
              ...parsed.index,
              generatedAt: '2026-12-04T06:00:00.000Z',
              dates: ['2026-12-03', '2026-12-04'],
              programmes: parsed.index.programmes.map((p) => ({
                ...p,
                dates: p.dates.filter((d) => d < 2),
                channelDates: p.channelDates
                  ? Object.fromEntries(
                      Object.entries(p.channelDates).map(([k, v]) => [k, v.filter((d) => d < 2)]),
                    )
                  : undefined,
              })),
            }),
            { status: 200 },
          );
        }
        return baseFetch(input, init);
      }) as typeof fetch,
      now: () => currentTime,
    });

    // User selects 2026-12-02, which expires in phase 2
    document.querySelector<HTMLButtonElement>('#day-tab-2026-12-02')?.click();
    await vi.waitFor(() => {
      expect(document.querySelector('#results-summary')?.textContent).toContain('Yesterday');
    });

    phase = 2;
    currentTime = new Date('2026-12-20T08:00:00.000Z');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => {
      expect(document.querySelector('#stale-notice')?.hasAttribute('hidden')).toBe(false);
      expect(document.querySelector('#results-summary')?.textContent).toContain('Thu 3 Dec');
    });

    ctrl.destroy();
  });

  it('channel-filter handles unknown channel IDs and sync before rebuildList safely', async () => {
    const { setupChannelFilter } = await import('../src/lib/channel-filter.ts');
    const ac = new AbortController();
    const input = document.createElement('input');
    const clearBtn = document.createElement('button');
    const chipsEl = document.createElement('div');
    const listEl = document.createElement('div');

    const filter = setupChannelFilter({
      input,
      clearBtn,
      chipsEl,
      listEl,
      signal: ac.signal,
      getState: () => ({ index: parsed.index, selectedChannelIds: ['non-existent-id'] }),
      onToggleChannel: () => {},
      onClearChannels: () => {},
    });

    filter.sync();
    expect(chipsEl.children).toHaveLength(0);
    ac.abort();
  });

  it('mounts cleanly against the real src/pages/index.astro template markup', async () => {
    const astroSource = readFileSync(path.resolve('src/pages/index.astro'), 'utf8');
    const match = /<Layout>([\s\S]*?)<script>/.exec(astroSource);
    expect(match?.[1]).toBeDefined();

    document.body.innerHTML = match![1]!;
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');

    const ctrl = await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    expect(document.querySelector('#results-summary')?.textContent).toContain(
      '2 episodes of Peter Rabbit on Today (Thu 3 Dec)',
    );
    ctrl.destroy();
  });

  it('validates channelDates bounds, optional broadcast strings, and epoch-scoped inFlightDays', async () => {
    const badChannelDatesIndex = {
      ...parsed.index,
      programmes: [
        {
          title: 'Peter Rabbit',
          channels: [0],
          dates: [0],
          channelDates: { 0: [99] },
        },
      ],
    };
    const badIdxClient = new EpgClient(
      '',
      (async () =>
        new Response(JSON.stringify(badChannelDatesIndex), { status: 200 })) as typeof fetch,
    );
    await expect(badIdxClient.loadIndex()).rejects.toThrow(/Invalid EPG index/);

    const badBroadcastClient = new EpgClient(
      '',
      (async () =>
        new Response(
          JSON.stringify([
            {
              p: 0,
              c: 0,
              s: '2026-12-03T09:00:00.000Z',
              e: '2026-12-03T09:30:00.000Z',
              episode: { toString: null },
            },
          ]),
          { status: 200 },
        )) as typeof fetch,
    );
    await expect(badBroadcastClient.loadDay('2026-12-03', 'v1')).rejects.toThrow(
      /Invalid broadcast schema/,
    );

    let resolveFirst!: (res: Response) => void;
    let callCount = 0;
    const epochClient = new EpgClient('', (() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify(parsed.days['2026-12-03'] ?? []), { status: 200 }),
      );
    }) as typeof fetch);

    const firstPromise = epochClient.loadDay('2026-12-03', 'v1');
    epochClient.clearCache();
    const secondRecords = await epochClient.loadDay('2026-12-03', 'v1');
    expect(callCount).toBe(2);
    expect(secondRecords).toEqual(parsed.days['2026-12-03']);
    resolveFirst(new Response(JSON.stringify([]), { status: 200 }));
    await firstPromise;
  });

  it('resets combobox activeOptionIndex when list shrinks and preserves day-tab focus', async () => {
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    const ctrl = await initApp(document, {
      fetchFn: createMockFetch(),
      now: () => new Date('2026-12-03T10:00:00.000Z'),
    });

    // Combobox activeOptionIndex reset when list shrinks (via channel filter and input)
    const searchInput = document.querySelector<HTMLInputElement>('#programme-search')!;
    searchInput.dispatchEvent(new Event('focus'));
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(searchInput.getAttribute('aria-activedescendant')).toBe('prog-opt-1');
    const bbc1Checkbox = document.querySelector<HTMLInputElement>(
      '#channel-list input[type="checkbox"]',
    )!;
    bbc1Checkbox.checked = true;
    bbc1Checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(searchInput.getAttribute('aria-activedescendant')).toBeNull();
    bbc1Checkbox.checked = false;
    bbc1Checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(searchInput.getAttribute('aria-activedescendant')).toBe('prog-opt-1');
    searchInput.value = 'Peter';
    searchInput.dispatchEvent(new Event('input'));
    expect(searchInput.getAttribute('aria-activedescendant')).toBeNull();

    // Day-tabs preserve focus on activation
    const allTab = document.querySelector<HTMLButtonElement>('#day-tab-all')!;
    allTab.focus();
    allTab.click();
    expect(document.activeElement?.id).toBe('day-tab-all');

    // Mousedown on listbox scrollbar prevents default blur and keeps dropdown open
    searchInput.dispatchEvent(new Event('focus'));
    const listboxEl = document.querySelector<HTMLUListElement>('#programme-listbox')!;
    expect(listboxEl.hidden).toBe(false);
    const mousedownEv = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    listboxEl.dispatchEvent(mousedownEv);
    expect(mousedownEv.defaultPrevented).toBe(true);
    expect(listboxEl.hidden).toBe(false);

    ctrl.destroy();
  });

  it('ignores aborted loadIndex rejection, refreshes index after 5 minutes on visibilitychange, and aborts channel listeners on destroy', async () => {
    // Aborted loadIndex rejection leaves DOM untouched
    let rejectLoad!: (err: Error) => void;
    const ac = new AbortController();
    const initPromise = initApp(document, {
      fetchFn: (() =>
        new Promise<Response>((_res, reject) => {
          rejectLoad = reject;
        })) as typeof fetch,
      signal: ac.signal,
    });
    ac.abort();
    rejectLoad(new Error('Network down'));
    await initPromise;
    expect(document.querySelector('#results-summary')?.textContent).toBe('');

    // 5-minute visibilitychange refresh on the same UK day
    window.localStorage.setItem('whatsonwhere:programme', 'Peter Rabbit');
    let currentTime = new Date('2026-12-03T10:00:00.000Z');
    let indexCalls = 0;
    const baseFetch = createMockFetch();
    const ctrl = await initApp(document, {
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/data/index.json')) {
          indexCalls += 1;
          if (indexCalls === 1) {
            return new Response(JSON.stringify(parsed.index), { status: 200 });
          }
          return new Response(
            JSON.stringify({ ...parsed.index, generatedAt: '2026-12-03T10:06:00.000Z' }),
            { status: 200 },
          );
        }
        return baseFetch(input, init);
      }) as typeof fetch,
      now: () => currentTime,
    });

    currentTime = new Date('2026-12-03T10:06:00.000Z');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => {
      expect(indexCalls).toBe(2);
    });

    // Destroy aborts dynamic checkbox listener
    const firstCheckbox = document.querySelector<HTMLInputElement>(
      '#channel-list input[type="checkbox"]',
    )!;
    ctrl.destroy();
    firstCheckbox.checked = !firstCheckbox.checked;
    firstCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem('whatsonwhere:channels')).toBeNull();
  });
});
