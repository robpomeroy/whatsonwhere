import { formatDayLabel, formatDuration, formatTime12h } from './dates.ts';
import { findNextAvailableDateKey, getBroadcastStatus, getProgrammeDateKeys } from './filter.ts';
import type { BroadcastRecord, EpgIndex } from './types.ts';

export function createBroadcastCard(
  record: BroadcastRecord,
  index: EpgIndex,
  selectedProgramme: string,
  now: Date,
): HTMLElement {
  const article = document.createElement('article');
  article.className = 'broadcast-card';

  const status = getBroadcastStatus(record.start, record.stop, now);
  if (status === 'finished') {
    article.classList.add('is-finished');
  }

  if (record.icon) {
    const img = document.createElement('img');
    img.src = record.icon;
    img.alt = record.subTitle ? `${selectedProgramme} — ${record.subTitle}` : selectedProgramme;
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

export function renderLoadError(
  summaryEl: HTMLElement,
  listEl: HTMLElement,
  onRetry: () => void,
  signal?: AbortSignal,
): void {
  summaryEl.textContent = 'Could not load TV listings.';
  listEl.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  const p = document.createElement('p');
  p.textContent =
    'There was a problem loading the schedule. Please check your connection and try again.';
  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'btn-secondary';
  retryBtn.textContent = 'Retry';
  retryBtn.addEventListener('click', onRetry, signal ? { signal } : undefined);
  empty.append(p, retryBtn);
  listEl.append(empty);
}

export interface EmptyMatchesParams {
  listEl: HTMLElement;
  index: EpgIndex;
  todayKey: string;
  selectedProgramme: string;
  selectedDay: string;
  selectedChannelIds: string[];
  programmeExists: boolean;
  signal?: AbortSignal;
  onChooseAnother: () => void;
  onSelectDay: (dayKey: string) => void;
  onClearChannels: () => void;
}

export function renderEmptyMatches(params: EmptyMatchesParams): void {
  const {
    listEl,
    index,
    todayKey,
    selectedProgramme,
    selectedDay,
    selectedChannelIds,
    programmeExists,
    signal,
    onChooseAnother,
    onSelectDay,
    onClearChannels,
  } = params;

  const listenerOpts = signal ? { signal } : undefined;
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
    clearProgBtn.addEventListener('click', onChooseAnother, listenerOpts);
    empty.append(clearProgBtn);
    listEl.append(empty);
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
    const availableDates = getProgrammeDateKeys(index, selectedProgramme, selectedChannelIds, true);
    const nextDate = findNextAvailableDateKey(availableDates, selectedDay);
    if (nextDate && nextDate !== selectedDay) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn-secondary';
      jumpBtn.textContent = `Jump to ${formatDayLabel(nextDate, todayKey)}`;
      jumpBtn.addEventListener('click', () => onSelectDay(nextDate), listenerOpts);
      actions.append(jumpBtn);
    }

    if (availableDates.length > 0 || (selectedChannelIds.length > 0 && index.dates.length > 0)) {
      const allDaysBtn = document.createElement('button');
      allDaysBtn.type = 'button';
      allDaysBtn.className = 'btn-secondary';
      allDaysBtn.textContent = 'View all days';
      allDaysBtn.addEventListener('click', () => onSelectDay('all'), listenerOpts);
      actions.append(allDaysBtn);
    }
  }

  if (selectedChannelIds.length > 0) {
    const clearChBtn = document.createElement('button');
    clearChBtn.type = 'button';
    clearChBtn.className = 'btn-secondary';
    clearChBtn.textContent = 'Clear channel filter';
    clearChBtn.addEventListener('click', onClearChannels, listenerOpts);
    actions.append(clearChBtn);
  }

  empty.append(actions);
  listEl.append(empty);
}
