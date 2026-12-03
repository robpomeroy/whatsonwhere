import { formatDayLabel, formatUpdatedAt, getUkDateKey } from './dates.ts';
import { renderDayTabs } from './day-tabs.ts';
import { EpgClient } from './epg-client.ts';
import { filterBroadcasts, getProgrammeDateKeys, searchProgrammes } from './filter.ts';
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

const MAX_DROPDOWN_OPTIONS = 80;

export async function initApp(
  root: Document | HTMLElement,
  options: AppOptions = {},
): Promise<AppController> {
  const baseUrl = options.baseUrl ?? '/';
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.now ?? (() => new Date());
  const storage = options.storage;
  const client = new EpgClient(baseUrl, fetchFn);
  const noopController: AppController = { destroy: () => {} };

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

  let programmeIndexByTitle = new Map<string, number>();
  function rebuildProgrammeIndex(): void {
    programmeIndexByTitle = new Map();
    index.programmes.forEach((p, idx) => programmeIndexByTitle.set(p.title, idx));
  }
  rebuildProgrammeIndex();

  let todayKey = getUkDateKey(nowFn());
  let selectedDay = index.dates.includes(todayKey) ? todayKey : (index.dates[0] ?? 'all');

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

  const validChannelIds = new Set(index.channels.map((c) => c.id));
  let selectedChannelIds: string[] = loadSavedChannels(storage).filter((id) =>
    validChannelIds.has(id),
  );
  let selectedProgramme: string | null = loadSavedProgramme(storage);
  let activeOptionIndex = -1;
  let isListboxOpen = false;
  let renderToken = 0;

  if (selectedProgramme) {
    programmeInput.value = selectedProgramme;
  }

  const channelRows: Array<{
    id: string;
    nameLower: string;
    label: HTMLLabelElement;
    checkbox: HTMLInputElement;
  }> = [];

  function buildChannelListOnce(): void {
    channelListEl!.replaceChildren();
    const emptyMsg = document.createElement('p');
    emptyMsg.id = 'channel-list-empty';
    emptyMsg.className = 'listbox-empty';
    emptyMsg.textContent = 'No channels match your search.';
    emptyMsg.hidden = true;

    for (const ch of index.channels) {
      const label = document.createElement('label');
      label.className = 'channel-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selectedChannelIds.includes(ch.id);
      checkbox.addEventListener('change', () => toggleChannel(ch.id));
      label.append(checkbox);

      if (ch.icon) {
        const img = document.createElement('img');
        img.src = ch.icon;
        img.alt = '';
        img.className = 'channel-logo';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.addEventListener('error', () => {
          img.hidden = true;
        });
        label.append(img);
      }

      const nameSpan = document.createElement('span');
      nameSpan.textContent = ch.name;
      label.append(nameSpan);

      channelListEl!.append(label);
      channelRows.push({ id: ch.id, nameLower: ch.name.toLowerCase(), label, checkbox });
    }

    channelListEl!.append(emptyMsg);
  }

  function syncChannelControls(): void {
    channelClearBtn!.hidden = selectedChannelIds.length === 0;
    channelChipsEl!.replaceChildren();

    const selectedSet = new Set(selectedChannelIds);
    for (const chId of selectedChannelIds) {
      const ch = index.channels.find((c) => c.id === chId);
      if (!ch) continue;
      const chip = document.createElement('span');
      chip.className = 'chip';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = ch.name;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.setAttribute('aria-label', `Remove ${ch.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => toggleChannel(ch.id));

      chip.append(nameSpan, removeBtn);
      channelChipsEl!.append(chip);
    }

    const needle = channelInput!.value.trim().toLowerCase();
    let visibleCount = 0;
    for (const row of channelRows) {
      row.checkbox.checked = selectedSet.has(row.id);
      const matches = !needle || row.nameLower.includes(needle);
      row.label.hidden = !matches;
      if (matches) visibleCount += 1;
    }

    const emptyMsg = channelListEl!.querySelector<HTMLElement>('#channel-list-empty');
    if (emptyMsg) {
      emptyMsg.hidden = visibleCount > 0;
    }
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
      onSelectDay: (dayKey) => {
        selectedDay = dayKey;
        refreshDayTabs();
        void renderResults();
      },
    });
  }

  function toggleChannel(channelId: string): void {
    selectedChannelIds = selectedChannelIds.includes(channelId)
      ? selectedChannelIds.filter((id) => id !== channelId)
      : [...selectedChannelIds, channelId];
    saveChannels(selectedChannelIds, storage);
    syncChannelControls();
    renderProgrammeOptions();
    refreshDayTabs();
    void renderResults();
  }

  function clearChannels(): void {
    selectedChannelIds = [];
    saveChannels([], storage);
    syncChannelControls();
    renderProgrammeOptions();
    refreshDayTabs();
    void renderResults();
  }

  function openListbox(): void {
    isListboxOpen = true;
    programmeInput!.setAttribute('aria-expanded', 'true');
    programmeListbox!.hidden = false;
    renderProgrammeOptions();
  }

  function closeListbox(): void {
    isListboxOpen = false;
    activeOptionIndex = -1;
    programmeInput!.setAttribute('aria-expanded', 'false');
    programmeInput!.removeAttribute('aria-activedescendant');
    programmeListbox!.hidden = true;
  }

  function selectProgramme(title: string | null): void {
    selectedProgramme = title;
    saveProgramme(title, storage);
    programmeInput!.value = title ?? '';
    programmeClearBtn!.hidden = !title;
    closeListbox();
    refreshDayTabs();
    void renderResults();
  }

  function updateActiveOptionInPlace(): void {
    const optionsList = programmeListbox!.querySelectorAll<HTMLLIElement>('.listbox-option');
    optionsList.forEach((opt, idx) => {
      const isActive = idx === activeOptionIndex;
      opt.classList.toggle('is-active', isActive);
      if (isActive) {
        programmeInput!.setAttribute('aria-activedescendant', opt.id);
        opt.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  function renderProgrammeOptions(): void {
    const query = programmeInput!.value === selectedProgramme ? '' : programmeInput!.value;
    const matches = searchProgrammes(index, query, selectedChannelIds);

    programmeFilterHint!.textContent =
      selectedChannelIds.length > 0
        ? `Showing programmes on ${selectedChannelIds.length} selected channel${selectedChannelIds.length === 1 ? '' : 's'}.`
        : 'Searching all Freeview TV channels.';

    programmeClearBtn!.hidden = !programmeInput!.value && !selectedProgramme;
    if (!isListboxOpen) return;

    programmeListbox!.replaceChildren();
    const visible = matches.slice(0, MAX_DROPDOWN_OPTIONS);

    if (visible.length === 0) {
      const li = document.createElement('li');
      li.className = 'listbox-empty';
      li.textContent = 'No matching programmes found.';
      programmeListbox!.append(li);
      return;
    }

    visible.forEach((prog, idx) => {
      const li = document.createElement('li');
      li.id = `prog-opt-${idx}`;
      li.className = 'listbox-option';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(prog.title === selectedProgramme));
      if (idx === activeOptionIndex) {
        li.classList.add('is-active');
        programmeInput!.setAttribute('aria-activedescendant', li.id);
      }

      const titleSpan = document.createElement('span');
      titleSpan.textContent = prog.title;
      li.append(titleSpan);

      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        selectProgramme(prog.title);
      });
      programmeListbox!.append(li);
    });

    if (matches.length > MAX_DROPDOWN_OPTIONS) {
      const moreLi = document.createElement('li');
      moreLi.className = 'listbox-empty';
      moreLi.textContent = `Showing first ${MAX_DROPDOWN_OPTIONS} of ${matches.length} programmes — type to narrow results.`;
      programmeListbox!.append(moreLi);
    }
  }

  async function renderResults(): Promise<void> {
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

    const programmeIdx = programmeIndexByTitle.get(selectedProgramme);
    if (programmeIdx === undefined) {
      resultsSummaryEl!.textContent = `${selectedProgramme} is not in this week's schedule.`;
      resultsListEl!.replaceChildren();
      renderEmptyMatches({
        listEl: resultsListEl!,
        index,
        todayKey,
        selectedProgramme,
        selectedDay,
        selectedChannelIds,
        programmeExists: false,
        onChooseAnother: () => {
          selectProgramme(null);
          programmeInput!.focus();
        },
        onSelectDay: (d) => {
          selectedDay = d;
          refreshDayTabs();
          void renderResults();
        },
        onClearChannels: clearChannels,
      });
      return;
    }

    const daysToFetch =
      selectedDay === 'all'
        ? getProgrammeDateKeys(index, selectedProgramme, selectedChannelIds)
        : [selectedDay];

    try {
      await Promise.all(daysToFetch.map((d) => client.loadDay(d, index.generatedAt)));
    } catch {
      if (myToken !== renderToken) return;
      renderLoadError(resultsSummaryEl!, resultsListEl!, () => void renderResults());
      return;
    }

    if (myToken !== renderToken) return;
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
        renderEmptyMatches({
          listEl: resultsListEl!,
          index,
          todayKey,
          selectedProgramme,
          selectedDay,
          selectedChannelIds,
          programmeExists: true,
          onChooseAnother: () => selectProgramme(null),
          onSelectDay: (d) => {
            selectedDay = d;
            refreshDayTabs();
            void renderResults();
          },
          onClearChannels: clearChannels,
        });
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
      renderEmptyMatches({
        listEl: resultsListEl!,
        index,
        todayKey,
        selectedProgramme,
        selectedDay,
        selectedChannelIds,
        programmeExists: true,
        onChooseAnother: () => selectProgramme(null),
        onSelectDay: (d) => {
          selectedDay = d;
          refreshDayTabs();
          void renderResults();
        },
        onClearChannels: clearChannels,
      });
      return;
    }

    const list = document.createElement('div');
    list.className = 'broadcast-list';
    for (const rec of dayRecords) {
      list.append(createBroadcastCard(rec, index, selectedProgramme, now));
    }
    resultsListEl!.append(list);
  }

  programmeInput.addEventListener('focus', () => openListbox());
  programmeInput.addEventListener('input', () => {
    activeOptionIndex = -1;
    openListbox();
  });
  programmeInput.addEventListener('blur', () => closeListbox());

  programmeInput.addEventListener('keydown', (e) => {
    const optionsList = programmeListbox.querySelectorAll<HTMLLIElement>('.listbox-option');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isListboxOpen) openListbox();
      const count = programmeListbox.querySelectorAll('.listbox-option').length;
      if (count > 0) {
        activeOptionIndex = (activeOptionIndex + 1) % count;
        updateActiveOptionInPlace();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isListboxOpen) openListbox();
      const count = programmeListbox.querySelectorAll('.listbox-option').length;
      if (count > 0) {
        activeOptionIndex = (activeOptionIndex - 1 + count) % count;
        updateActiveOptionInPlace();
      }
    } else if (e.key === 'Enter' && isListboxOpen) {
      e.preventDefault();
      const hasTypedQuery =
        programmeInput.value.trim() !== '' && programmeInput.value !== selectedProgramme;
      const target = optionsList[activeOptionIndex] ?? (hasTypedQuery ? optionsList[0] : undefined);
      const text = target?.textContent;
      if (text) selectProgramme(text);
    } else if (e.key === 'Escape') {
      closeListbox();
    }
  });

  programmeClearBtn.addEventListener('click', () => {
    selectProgramme(null);
    programmeInput.focus();
  });

  channelInput.addEventListener('input', () => syncChannelControls());
  channelClearBtn.addEventListener('click', clearChannels);

  const onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') return;
    const newTodayKey = getUkDateKey(nowFn());
    if (newTodayKey !== todayKey) {
      const prevTodayKey = todayKey;
      todayKey = newTodayKey;
      void (async () => {
        try {
          const freshIndex = await client.loadIndex();
          if (freshIndex.generatedAt !== index.generatedAt) {
            index = freshIndex;
            client.clearCache();
            rebuildProgrammeIndex();
            updatedAtEl!.textContent = `Schedule last updated: ${formatUpdatedAt(index.generatedAt)}`;
          }
        } catch {
          // Keep existing index if offline.
        }
        if (selectedDay === prevTodayKey && index.dates.includes(newTodayKey)) {
          selectedDay = newTodayKey;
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
    document.addEventListener('visibilitychange', onVisibilityChange, { signal: options.signal });
  }

  buildChannelListOnce();
  syncChannelControls();
  renderProgrammeOptions();
  updateStaleNotice();
  refreshDayTabs();
  await renderResults();

  return {
    destroy: () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    },
  };
}
