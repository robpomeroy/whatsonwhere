import {
  formatDayLabel,
  formatDuration,
  formatTime12h,
  formatUpdatedAt,
  getUkDateKey,
} from './dates.ts';
import {
  filterBroadcasts,
  findNextAvailableDateKey,
  getBroadcastStatus,
  getProgrammeDateKeys,
  searchChannels,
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

function joinBase(baseUrl: string, relativePath: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
  return `${normalizedBase}${cleanRel}`;
}

export async function initApp(
  root: Document | HTMLElement,
  options: AppOptions = {},
): Promise<void> {
  const baseUrl = options.baseUrl ?? '/';
  const fetchFn = options.fetchFn ?? fetch;
  const nowFn = options.now ?? (() => new Date());
  const storage = options.storage;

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
    const res = await fetchFn(joinBase(baseUrl, 'data/index.json'));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    index = (await res.json()) as EpgIndex;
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

  const todayKey = getUkDateKey(nowFn());
  const hasToday = index.dates.includes(todayKey);
  const defaultDay = hasToday ? todayKey : (index.dates[0] ?? 'all');

  if (!hasToday && index.dates.length > 0) {
    staleNoticeEl.hidden = false;
    staleNoticeEl.textContent = `Today's date is not in this schedule. Showing ${formatDayLabel(defaultDay, todayKey)} instead (last updated ${formatUpdatedAt(index.generatedAt)}).`;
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
  const dayCache = new Map<string, BroadcastRecord[]>();

  if (selectedProgramme) {
    programmeInput.value = selectedProgramme;
  }

  async function ensureDayLoaded(dateKey: string): Promise<BroadcastRecord[]> {
    const cached = dayCache.get(dateKey);
    if (cached) return cached;
    const res = await fetchFn(joinBase(baseUrl, `data/days/${dateKey}.json`));
    if (!res.ok) return [];
    const data = (await res.json()) as BroadcastRecord[];
    dayCache.set(dateKey, data);
    return data;
  }

  async function ensureSelectedDaysLoaded(): Promise<void> {
    if (selectedDay === 'all') {
      await Promise.all(index.dates.map((d) => ensureDayLoaded(d)));
    } else if (selectedDay) {
      await ensureDayLoaded(selectedDay);
    }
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
    renderAll();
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
  }

  function toggleChannel(channelId: string): void {
    if (selectedChannelIds.includes(channelId)) {
      selectedChannelIds = selectedChannelIds.filter((id) => id !== channelId);
    } else {
      selectedChannelIds = [...selectedChannelIds, channelId];
    }
    saveChannels(selectedChannelIds, storage);
    renderChannelControls();
    renderProgrammeOptions();
    renderResults();
  }

  function renderChannelControls(): void {
    channelClearBtn!.hidden = selectedChannelIds.length === 0;
    channelChipsEl!.replaceChildren();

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

    const filteredChannels = searchChannels(index.channels, channelInput!.value);
    channelListEl!.replaceChildren();

    if (filteredChannels.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'listbox-empty';
      empty.textContent = 'No channels match your search.';
      channelListEl!.append(empty);
      return;
    }

    for (const ch of filteredChannels) {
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
    }
  }

  function renderDayTabs(): void {
    dayTabsEl!.replaceChildren();
    const programmeDates = selectedProgramme
      ? new Set(getProgrammeDateKeys(index, selectedProgramme))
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

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(selectedDay === item.key));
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

      dayTabsEl!.append(btn);
    }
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

  async function renderResults(): Promise<void> {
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

    await ensureSelectedDaysLoaded();
    const now = nowFn();

    if (selectedDay === 'all') {
      let totalCount = 0;
      const fragment = document.createDocumentFragment();

      for (const dateKey of index.dates) {
        const dayRecords = filterBroadcasts(
          index,
          dayCache.get(dateKey) ?? [],
          selectedProgramme,
          selectedChannelIds,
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
        renderEmptyMatches();
      } else {
        resultsListEl!.append(fragment);
      }
      return;
    }

    const dayRecords = filterBroadcasts(
      index,
      dayCache.get(selectedDay) ?? [],
      selectedProgramme,
      selectedChannelIds,
    );
    const dayLabel = formatDayLabel(selectedDay, todayKey);
    resultsSummaryEl!.textContent = `${dayRecords.length} ${dayRecords.length === 1 ? 'episode' : 'episodes'} of ${selectedProgramme} on ${dayLabel}`;
    resultsListEl!.replaceChildren();

    if (dayRecords.length === 0) {
      renderEmptyMatches();
      return;
    }

    const list = document.createElement('div');
    list.className = 'broadcast-list';
    for (const rec of dayRecords) {
      list.append(createBroadcastCard(rec, now));
    }
    resultsListEl!.append(list);
  }

  function renderEmptyMatches(): void {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent =
      selectedChannelIds.length > 0
        ? `No broadcasts of ${selectedProgramme} match your selected day and channel filter.`
        : `No broadcasts of ${selectedProgramme} are scheduled on this day.`;
    empty.append(p);

    const actions = document.createElement('div');
    actions.className = 'empty-actions';

    if (selectedDay !== 'all') {
      const availableDates = getProgrammeDateKeys(index, selectedProgramme ?? '');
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

    if (selectedChannelIds.length > 0) {
      const clearChBtn = document.createElement('button');
      clearChBtn.type = 'button';
      clearChBtn.className = 'btn-secondary';
      clearChBtn.textContent = 'Clear channel filter';
      clearChBtn.addEventListener('click', () => {
        selectedChannelIds = [];
        saveChannels([], storage);
        renderChannelControls();
        renderProgrammeOptions();
        void renderResults();
      });
      actions.append(clearChBtn);
    }

    empty.append(actions);
    resultsListEl!.append(empty);
  }

  async function renderAll(): Promise<void> {
    renderChannelControls();
    renderProgrammeOptions();
    renderDayTabs();
    await renderResults();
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
        renderProgrammeOptions();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isListboxOpen) openListbox();
      const count = programmeListbox.querySelectorAll('.listbox-option').length;
      if (count > 0) {
        activeOptionIndex = (activeOptionIndex - 1 + count) % count;
        renderProgrammeOptions();
      }
    } else if (e.key === 'Enter' && isListboxOpen) {
      e.preventDefault();
      const target = optionsList[activeOptionIndex] ?? optionsList[0];
      if (target?.textContent) {
        selectProgramme(target.textContent);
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
    renderChannelControls();
  });

  channelClearBtn.addEventListener('click', () => {
    selectedChannelIds = [];
    saveChannels([], storage);
    renderChannelControls();
    renderProgrammeOptions();
    void renderResults();
  });

  await renderAll();
}
