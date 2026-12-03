import {
  formatDayLabel,
  formatDuration,
  formatTime12h,
  formatUpdatedAt,
  getUkDateKey,
} from './dates.ts';
import { EpgClient } from './epg-client.ts';
import {
  filterBroadcasts,
  findNextAvailableDateKey,
  getBroadcastStatus,
  getProgrammeDateKeys,
  searchProgrammes,
} from './filter.ts';
import { loadSavedChannels, loadSavedProgramme, saveChannels, saveProgramme } from './storage.ts';
import type { BroadcastRecord, EpgIndex } from './types.ts';

export interface AppOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
  storage?: Storage;
}

const MAX_DROPDOWN_OPTIONS = 80;

export async function initApp(
  root: Document | HTMLElement,
  options: AppOptions = {},
): Promise<void> {
  const baseUrl = options.baseUrl ?? '/';
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.now ?? (() => new Date());
  const storage = options.storage;
  const client = new EpgClient(baseUrl, fetchFn);

  const programmeInput = root.querySelector<HTMLInputElement>('#programme-search');
  const programmeClearBtn = root.querySelector<HTMLButtonElement>('#programme-clear');
  const programmeListbox = root.querySelector<HTMLUListElement>('#programme-listbox');
  const programmeFilterHint = root.querySelector<HTMLElement>('#programme-filter-hint');

  const channelInput = root.querySelector<HTMLInputElement>('#channel-search');
  const channelClearBtn = root.querySelector<HTMLButtonElement>('#channel-clear');
  const channelChipsEl = root.querySelector<HTMLElement>('#channel-chips');
  const channelListEl = root.querySelector<HTMLElement>('#channel-list');

  const dayTabsEl = root.querySelector<HTMLElement>('#day-tabs');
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
    return;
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
    return;
  }

  const programmeIndexByTitle = new Map<string, number>();
  index.programmes.forEach((p, idx) => programmeIndexByTitle.set(p.title, idx));

  let todayKey = getUkDateKey(nowFn());
  const hasToday = index.dates.includes(todayKey);
  const defaultDay = hasToday ? todayKey : (index.dates[0] ?? 'all');

  function updateStaleNotice(): void {
    const currentHasToday = index.dates.includes(todayKey);
    if (!currentHasToday && index.dates.length > 0) {
      staleNoticeEl!.hidden = false;
      staleNoticeEl!.textContent = `Today's date is not in this schedule. Showing ${formatDayLabel(selectedDay === 'all' ? (index.dates[0] ?? todayKey) : selectedDay, todayKey)} instead (last updated ${formatUpdatedAt(index.generatedAt)}).`;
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
  let selectedDay: string = defaultDay; // Never memorised between visits.
  let activeOptionIndex = -1;
  let isListboxOpen = false;
  let renderToken = 0;

  if (selectedProgramme) {
    programmeInput.value = selectedProgramme;
  }

  // Build channel list DOM nodes once to preserve keyboard focus and scroll position.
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

  function toggleChannel(channelId: string): void {
    if (selectedChannelIds.includes(channelId)) {
      selectedChannelIds = selectedChannelIds.filter((id) => id !== channelId);
    } else {
      selectedChannelIds = [...selectedChannelIds, channelId];
    }
    saveChannels(selectedChannelIds, storage);
    syncChannelControls();
    renderProgrammeOptions();
    renderDayTabs();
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
    renderDayTabs();
    void renderResults();
  }

  function updateActiveOptionInPlace(): void {
    const options = programmeListbox!.querySelectorAll<HTMLLIElement>('.listbox-option');
    options.forEach((opt, idx) => {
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

    if (selectedChannelIds.length > 0) {
      programmeFilterHint!.textContent = `Showing programmes on ${selectedChannelIds.length} selected channel${selectedChannelIds.length === 1 ? '' : 's'}.`;
    } else {
      programmeFilterHint!.textContent = 'Searching all Freeview TV channels.';
    }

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

  function renderDayTabs(): void {
    dayTabsEl!.replaceChildren();
    const programmeDates = selectedProgramme
      ? new Set(getProgrammeDateKeys(index, selectedProgramme, selectedChannelIds))
      : new Set<string>();

    const items: Array<{ key: string; label: string; hasMatch: boolean }> = index.dates.map(
      (dateKey) => ({
        key: dateKey,
        label: formatDayLabel(dateKey, todayKey),
        hasMatch: programmeDates.has(dateKey),
      }),
    );
    items.push({
      key: 'all',
      label: 'All days',
      hasMatch: programmeDates.size > 0,
    });

    items.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-tab';
      btn.setAttribute('role', 'tab');
      const isSelected = selectedDay === item.key;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.setAttribute('tabindex', isSelected ? '0' : '-1');
      btn.textContent = item.label;

      if (selectedProgramme && item.hasMatch) {
        const dot = document.createElement('span');
        dot.className = 'day-dot';
        dot.setAttribute('aria-hidden', 'true');
        btn.append(dot);
      }

      btn.addEventListener('click', () => {
        selectedDay = item.key;
        renderDayTabs();
        void renderResults();
      });

      btn.addEventListener('keydown', (e) => {
        let nextIdx: number | null = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = items.length - 1;

        if (nextIdx !== null) {
          e.preventDefault();
          const nextItem = items[nextIdx];
          if (!nextItem) return;
          selectedDay = nextItem.key;
          renderDayTabs();
          const tabs = dayTabsEl!.querySelectorAll<HTMLButtonElement>('.day-tab');
          tabs[nextIdx]?.focus();
          void renderResults();
        }
      });

      dayTabsEl!.append(btn);
    });
  }

  function createBroadcastCard(record: BroadcastRecord, now: Date): HTMLElement {
    const article = document.createElement('article');
    article.className = 'broadcast-card';

    const status = getBroadcastStatus(record.start, record.stop, now);
    if (status === 'finished') {
      article.classList.add('is-finished');
    }

    if (record.icon) {
      const img = document.createElement('img');
      img.src = record.icon;
      img.alt = record.subTitle
        ? `${selectedProgramme} — ${record.subTitle}`
        : (selectedProgramme ?? 'Programme image');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.addEventListener('error', () => {
        img.remove();
      });
      article.append(img);
    }

    const body = document.createElement('div');

    const header = document.createElement('header');
    header.className = 'broadcast-header';

    const timeEl = document.createElement('p');
    timeEl.className = 'broadcast-time';
    timeEl.textContent = `${formatTime12h(record.start)} – ${formatTime12h(record.stop)}`;

    const durationEl = document.createElement('span');
    durationEl.className = 'broadcast-duration';
    durationEl.textContent = formatDuration(record.start, record.stop);

    header.append(timeEl, durationEl);

    if (status === 'on-now' || status === 'finished') {
      const badge = document.createElement('span');
      badge.className = status === 'on-now' ? 'status-badge is-on-now' : 'status-badge';
      badge.textContent = status === 'on-now' ? 'On now' : 'Finished';
      header.append(badge);
    }

    body.append(header);

    const channel = index.channels[record.c];
    if (channel) {
      const channelMeta = document.createElement('div');
      channelMeta.className = 'channel-meta';

      if (channel.icon) {
        const logo = document.createElement('img');
        logo.src = channel.icon;
        logo.alt = '';
        logo.className = 'channel-logo';
        logo.loading = 'lazy';
        logo.decoding = 'async';
        logo.setAttribute('referrerpolicy', 'no-referrer');
        logo.addEventListener('error', () => {
          logo.remove();
        });
        channelMeta.append(logo);
      }

      const chName = document.createElement('span');
      chName.textContent = channel.name;
      channelMeta.append(chName);
      body.append(channelMeta);
    }

    if (record.subTitle || record.episode) {
      const epEl = document.createElement('p');
      epEl.className = 'episode-title';
      epEl.textContent = [record.episode, record.subTitle].filter(Boolean).join(' · ');
      body.append(epEl);
    }

    if (record.desc) {
      const descEl = document.createElement('p');
      descEl.className = 'episode-desc';
      descEl.textContent = record.desc;
      body.append(descEl);
    }

    article.append(body);
    return article;
  }

  function renderLoadError(): void {
    resultsSummaryEl!.textContent = 'Could not load TV listings for this day.';
    resultsListEl!.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent =
      'There was a problem loading the schedule. Please check your connection and try again.';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn-secondary';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', () => void renderResults());
    empty.append(p, retryBtn);
    resultsListEl!.append(empty);
  }

  function renderEmptyMatches(programmeExists: boolean): void {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');

    if (!programmeExists) {
      p.textContent = `${selectedProgramme} has no upcoming broadcasts in this schedule.`;
      empty.append(p);
      const clearProgBtn = document.createElement('button');
      clearProgBtn.type = 'button';
      clearProgBtn.className = 'btn-secondary';
      clearProgBtn.textContent = 'Choose another programme';
      clearProgBtn.addEventListener('click', () => {
        selectProgramme(null);
        programmeInput!.focus();
      });
      empty.append(clearProgBtn);
      resultsListEl!.append(empty);
      return;
    }

    p.textContent =
      selectedChannelIds.length > 0
        ? `No broadcasts of ${selectedProgramme} match your selected day and channel filter.`
        : `No broadcasts of ${selectedProgramme} are scheduled on this day.`;
    empty.append(p);

    const actions = document.createElement('div');
    actions.className = 'empty-actions';

    if (selectedDay !== 'all') {
      const availableDates = getProgrammeDateKeys(
        index,
        selectedProgramme ?? '',
        selectedChannelIds,
      );
      const nextDate = findNextAvailableDateKey(availableDates, selectedDay);
      if (nextDate && nextDate !== selectedDay) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'btn-secondary';
        jumpBtn.textContent = `Jump to ${formatDayLabel(nextDate, todayKey)}`;
        jumpBtn.addEventListener('click', () => {
          selectedDay = nextDate;
          renderDayTabs();
          void renderResults();
        });
        actions.append(jumpBtn);
      }

      if (availableDates.length > 0) {
        const allDaysBtn = document.createElement('button');
        allDaysBtn.type = 'button';
        allDaysBtn.className = 'btn-secondary';
        allDaysBtn.textContent = 'View all days';
        allDaysBtn.addEventListener('click', () => {
          selectedDay = 'all';
          renderDayTabs();
          void renderResults();
        });
        actions.append(allDaysBtn);
      }
    }

    if (selectedChannelIds.length > 0) {
      const clearChBtn = document.createElement('button');
      clearChBtn.type = 'button';
      clearChBtn.className = 'btn-secondary';
      clearChBtn.textContent = 'Clear channel filter';
      clearChBtn.addEventListener('click', () => {
        selectedChannelIds = [];
        saveChannels([], storage);
        syncChannelControls();
        renderProgrammeOptions();
        renderDayTabs();
        void renderResults();
      });
      actions.append(clearChBtn);
    }

    empty.append(actions);
    resultsListEl!.append(empty);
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
      renderEmptyMatches(false);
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
      renderLoadError();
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
          groupList.append(createBroadcastCard(rec, now));
        }
        fragment.append(groupList);
      }

      resultsSummaryEl!.textContent = `${totalCount} ${totalCount === 1 ? 'episode' : 'episodes'} of ${selectedProgramme} across all days`;
      resultsListEl!.replaceChildren();

      if (totalCount === 0) {
        renderEmptyMatches(true);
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
      renderEmptyMatches(true);
      return;
    }

    const list = document.createElement('div');
    list.className = 'broadcast-list';
    for (const rec of dayRecords) {
      list.append(createBroadcastCard(rec, now));
    }
    resultsListEl!.append(list);
  }

  programmeInput.addEventListener('focus', () => openListbox());
  programmeInput.addEventListener('input', () => {
    activeOptionIndex = -1;
    openListbox();
  });
  programmeInput.addEventListener('blur', () => {
    closeListbox();
  });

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
      if (text) {
        selectProgramme(text);
      }
    } else if (e.key === 'Escape') {
      closeListbox();
    }
  });

  programmeClearBtn.addEventListener('click', () => {
    selectProgramme(null);
    programmeInput.focus();
  });

  channelInput.addEventListener('input', () => {
    syncChannelControls();
  });

  channelClearBtn.addEventListener('click', () => {
    selectedChannelIds = [];
    saveChannels([], storage);
    syncChannelControls();
    renderProgrammeOptions();
    renderDayTabs();
    void renderResults();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const newTodayKey = getUkDateKey(nowFn());
      if (newTodayKey !== todayKey) {
        todayKey = newTodayKey;
        updateStaleNotice();
        renderDayTabs();
      }
      void renderResults();
    });
  }

  buildChannelListOnce();
  syncChannelControls();
  renderProgrammeOptions();
  updateStaleNotice();
  renderDayTabs();
  await renderResults();
}
