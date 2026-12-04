import { setupChannelFilter } from './channel-filter.ts';
import { setupProgrammeCombobox } from './combobox.ts';
import { formatDayLabel, formatUpdatedAt, getUkDateKey } from './dates.ts';
import { renderDayTabs } from './day-tabs.ts';
import { EpgClient } from './epg-client.ts';
import { filterBroadcasts, getProgrammeDateKeys } from './filter.ts';
import { createBroadcastCard, renderEmptyMatches, renderLoadError } from './results-view.ts';
import { loadSavedChannels, loadSavedProgramme, saveChannels, saveProgramme } from './storage.ts';
import type { EpgIndex } from './types.ts';

export interface AppOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
  storage?: Storage;
  signal?: AbortSignal;
}

export interface AppController {
  destroy: () => void;
}

export async function initApp(
  root: Document | HTMLElement,
  options: AppOptions = {},
): Promise<AppController> {
  const baseUrl = options.baseUrl ?? '/';
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.now ?? (() => new Date());
  const storage = options.storage;
  const client = new EpgClient(baseUrl, fetchFn);
  const internalAc = new AbortController();
  const noopController: AppController = { destroy: () => {} };

  if (options.signal) {
    if (options.signal.aborted) return noopController;
    options.signal.addEventListener('abort', () => internalAc.abort(), { once: true });
  }

  const programmeInput = root.querySelector<HTMLInputElement>('#programme-search');
  const programmeClearBtn = root.querySelector<HTMLButtonElement>('#programme-clear');
  const programmeListbox = root.querySelector<HTMLUListElement>('#programme-listbox');
  const programmeFilterHint = root.querySelector<HTMLElement>('#programme-filter-hint');
  const channelInput = root.querySelector<HTMLInputElement>('#channel-search');
  const channelClearBtn = root.querySelector<HTMLButtonElement>('#channel-clear');
  const channelChipsEl = root.querySelector<HTMLElement>('#channel-chips');
  const channelListEl = root.querySelector<HTMLElement>('#channel-list');
  const dayTabsEl = root.querySelector<HTMLElement>('#day-tabs');
  const resultsPanelEl = root.querySelector<HTMLElement>('#results-panel');
  const staleNoticeEl = root.querySelector<HTMLElement>('#stale-notice');
  const resultsSummaryEl = root.querySelector<HTMLElement>('#results-summary');
  const resultsListEl = root.querySelector<HTMLElement>('#results-list');
  const updatedAtEl = root.querySelector<HTMLElement>('#schedule-updated');

  if (
    !programmeInput ||
    !programmeClearBtn ||
    !programmeListbox ||
    !programmeFilterHint ||
    !channelInput ||
    !channelClearBtn ||
    !channelChipsEl ||
    !channelListEl ||
    !dayTabsEl ||
    !staleNoticeEl ||
    !resultsSummaryEl ||
    !resultsListEl ||
    !updatedAtEl
  ) {
    return noopController;
  }

  let index: EpgIndex;
  try {
    index = await client.loadIndex();
  } catch {
    if (internalAc.signal.aborted) return noopController;
    resultsSummaryEl.textContent = 'Schedule data is not available yet.';
    resultsListEl.replaceChildren();
    const msg = document.createElement('div');
    msg.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent = 'Could not load TV listings. Please try again later.';
    msg.append(p);
    resultsListEl.append(msg);
    return noopController;
  }

  if (internalAc.signal.aborted) return noopController;

  let programmeIndexByTitle = new Map<string, number>();
  function rebuildProgrammeIndex(): void {
    programmeIndexByTitle = new Map();
    index.programmes.forEach((p, idx) => programmeIndexByTitle.set(p.title, idx));
  }
  rebuildProgrammeIndex();

  let todayKey = getUkDateKey(nowFn());
  let selectedDay = index.dates.includes(todayKey) ? todayKey : (index.dates[0] ?? 'all');
  let lastIndexCheckMs = nowFn().getTime();
  let refreshSeq = 0;

  function updateStaleNotice(): void {
    if (!index.dates.includes(todayKey) && index.dates.length > 0) {
      staleNoticeEl!.hidden = false;
      const shownKey = selectedDay === 'all' ? (index.dates[0] ?? todayKey) : selectedDay;
      staleNoticeEl!.textContent = `Today's date is not in this schedule. Showing ${formatDayLabel(shownKey, todayKey)} instead (last updated ${formatUpdatedAt(index.generatedAt)}).`;
    } else {
      staleNoticeEl!.hidden = true;
    }
  }

  updatedAtEl.textContent = `Schedule last updated: ${formatUpdatedAt(index.generatedAt)}`;

  function filterValidChannels(ids: string[]): string[] {
    const validIds = new Set(index.channels.map((c) => c.id));
    return ids.filter((id) => validIds.has(id));
  }

  let selectedChannelIds: string[] = filterValidChannels(loadSavedChannels(storage));
  let selectedProgramme: string | null = loadSavedProgramme(storage);
  let renderToken = 0;

  if (selectedProgramme) {
    programmeInput.value = selectedProgramme;
  }

  function selectProgramme(title: string | null, focusInput = false): void {
    selectedProgramme = title;
    saveProgramme(title, storage);
    programmeInput!.value = title ?? '';
    combobox.render();
    refreshDayTabs();
    void renderResults();
    if (focusInput) {
      programmeInput!.focus();
    }
  }

  const combobox = setupProgrammeCombobox({
    input: programmeInput,
    clearBtn: programmeClearBtn,
    listbox: programmeListbox,
    filterHint: programmeFilterHint,
    signal: internalAc.signal,
    getState: () => ({ index, selectedProgramme, selectedChannelIds }),
    onSelect: (title) => selectProgramme(title),
  });

  const channelFilter = setupChannelFilter({
    input: channelInput,
    clearBtn: channelClearBtn,
    chipsEl: channelChipsEl,
    listEl: channelListEl,
    signal: internalAc.signal,
    getState: () => ({ index, selectedChannelIds }),
    onToggleChannel: (channelId) => {
      selectedChannelIds = selectedChannelIds.includes(channelId)
        ? selectedChannelIds.filter((id) => id !== channelId)
        : [...selectedChannelIds, channelId];
      saveChannels(selectedChannelIds, storage);
      channelFilter.sync();
      combobox.render();
      refreshDayTabs();
      void renderResults();
    },
    onClearChannels: clearChannels,
  });

  function clearChannels(): void {
    selectedChannelIds = [];
    saveChannels([], storage);
    channelFilter.sync();
    combobox.render();
    refreshDayTabs();
    void renderResults();
  }

  function selectDay(dayKey: string): void {
    if (dayKey !== 'all' && !index.dates.includes(dayKey)) return;
    selectedDay = dayKey;
    refreshDayTabs();
    void renderResults();
  }

  function refreshDayTabs(): void {
    renderDayTabs({
      container: dayTabsEl!,
      resultsPanel: resultsPanelEl,
      index,
      todayKey,
      selectedDay,
      selectedProgramme,
      selectedChannelIds,
      onSelectDay: selectDay,
    });
  }

  async function renderResults(): Promise<void> {
    if (internalAc.signal.aborted) return;
    const myToken = ++renderToken;

    if (!selectedProgramme) {
      resultsSummaryEl!.textContent = 'Choose a programme above to see upcoming episodes.';
      resultsListEl!.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = 'Search for a programme title (such as Peter Rabbit) to view its schedule.';
      empty.append(p);
      resultsListEl!.append(empty);
      return;
    }

    const emptyCallbacks = {
      listEl: resultsListEl!,
      index,
      todayKey,
      selectedProgramme,
      selectedDay,
      selectedChannelIds,
      onChooseAnother: () => selectProgramme(null, true),
      onSelectDay: selectDay,
      onClearChannels: clearChannels,
      signal: internalAc.signal,
    };

    const programmeIdx = programmeIndexByTitle.get(selectedProgramme);
    if (programmeIdx === undefined) {
      resultsSummaryEl!.textContent = `${selectedProgramme} is not in this week's schedule.`;
      resultsListEl!.replaceChildren();
      renderEmptyMatches({ ...emptyCallbacks, programmeExists: false });
      return;
    }

    const daysToFetch =
      selectedDay === 'all'
        ? getProgrammeDateKeys(index, selectedProgramme, selectedChannelIds)
        : [selectedDay];

    try {
      await Promise.all(daysToFetch.map((d) => client.loadDay(d, index.generatedAt)));
    } catch {
      if (myToken !== renderToken || internalAc.signal.aborted) return;
      renderLoadError(
        resultsSummaryEl!,
        resultsListEl!,
        () => void renderResults(),
        internalAc.signal,
      );
      return;
    }

    if (myToken !== renderToken || internalAc.signal.aborted) return;
    const now = nowFn();

    if (selectedDay === 'all') {
      let totalCount = 0;
      const fragment = document.createDocumentFragment();

      for (const dateKey of daysToFetch) {
        const dayRecords = filterBroadcasts(
          index,
          client.getCachedDay(dateKey) ?? [],
          selectedProgramme,
          selectedChannelIds,
          programmeIdx,
        );
        if (dayRecords.length === 0) continue;

        totalCount += dayRecords.length;
        const heading = document.createElement('h2');
        heading.className = 'date-group-heading';
        heading.textContent = formatDayLabel(dateKey, todayKey);
        fragment.append(heading);

        const groupList = document.createElement('div');
        groupList.className = 'broadcast-list';
        for (const rec of dayRecords) {
          groupList.append(createBroadcastCard(rec, index, selectedProgramme, now));
        }
        fragment.append(groupList);
      }

      resultsSummaryEl!.textContent = `${totalCount} ${totalCount === 1 ? 'episode' : 'episodes'} of ${selectedProgramme} across all days`;
      resultsListEl!.replaceChildren();
      if (totalCount === 0) {
        renderEmptyMatches({ ...emptyCallbacks, programmeExists: true });
      } else {
        resultsListEl!.append(fragment);
      }
      return;
    }

    const dayRecords = filterBroadcasts(
      index,
      client.getCachedDay(selectedDay) ?? [],
      selectedProgramme,
      selectedChannelIds,
      programmeIdx,
    );
    const dayLabel = formatDayLabel(selectedDay, todayKey);
    resultsSummaryEl!.textContent = `${dayRecords.length} ${dayRecords.length === 1 ? 'episode' : 'episodes'} of ${selectedProgramme} on ${dayLabel}`;
    resultsListEl!.replaceChildren();

    if (dayRecords.length === 0) {
      renderEmptyMatches({ ...emptyCallbacks, programmeExists: true });
      return;
    }

    const list = document.createElement('div');
    list.className = 'broadcast-list';
    for (const rec of dayRecords) {
      list.append(createBroadcastCard(rec, index, selectedProgramme, now));
    }
    resultsListEl!.append(list);
  }

  const onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible' || internalAc.signal.aborted) return;
    const now = nowFn();
    const nowMs = now.getTime();
    const newTodayKey = getUkDateKey(now);
    const dayChanged = newTodayKey !== todayKey;
    const staleIndexCheck = nowMs - lastIndexCheckMs >= 300_000;
    if (dayChanged || staleIndexCheck) {
      const prevTodayKey = todayKey;
      todayKey = newTodayKey;
      lastIndexCheckMs = nowMs;
      const mySeq = ++refreshSeq;
      void (async () => {
        try {
          const freshIndex = await client.loadIndex();
          if (internalAc.signal.aborted || mySeq !== refreshSeq) return;
          if (freshIndex.generatedAt !== index.generatedAt) {
            index = freshIndex;
            client.clearCache();
            rebuildProgrammeIndex();
            selectedChannelIds = filterValidChannels(selectedChannelIds);
            saveChannels(selectedChannelIds, storage);
            channelFilter.rebuildList();
            channelFilter.sync();
            combobox.render();
            updatedAtEl!.textContent = `Schedule last updated: ${formatUpdatedAt(index.generatedAt)}`;
          }
        } catch {
          // Keep existing index if offline.
        }
        if (internalAc.signal.aborted || mySeq !== refreshSeq) return;
        if (dayChanged && selectedDay === prevTodayKey && index.dates.includes(newTodayKey)) {
          selectedDay = newTodayKey;
        } else if (selectedDay !== 'all' && !index.dates.includes(selectedDay)) {
          selectedDay = index.dates.includes(newTodayKey) ? newTodayKey : (index.dates[0] ?? 'all');
        }
        updateStaleNotice();
        refreshDayTabs();
        void renderResults();
      })();
      return;
    }
    void renderResults();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange, {
      signal: internalAc.signal,
    });
  }

  channelFilter.rebuildList();
  channelFilter.sync();
  combobox.render();
  updateStaleNotice();
  refreshDayTabs();
  await renderResults();

  return {
    destroy: () => internalAc.abort(),
  };
}
