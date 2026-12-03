import { formatDayLabel } from './dates.ts';
import { getProgrammeDateKeys } from './filter.ts';
import type { EpgIndex } from './types.ts';

export interface DayTabsParams {
  container: HTMLElement;
  resultsPanel: HTMLElement | null;
  index: EpgIndex;
  todayKey: string;
  selectedDay: string;
  selectedProgramme: string | null;
  selectedChannelIds: string[];
  onSelectDay: (dayKey: string) => void;
}

export function renderDayTabs(params: DayTabsParams): void {
  const {
    container,
    resultsPanel,
    index,
    todayKey,
    selectedDay,
    selectedProgramme,
    selectedChannelIds,
    onSelectDay,
  } = params;

  const hadFocus = typeof document !== 'undefined' && container.contains(document.activeElement);

  container.replaceChildren();
  const programmeDates = selectedProgramme
    ? new Set(getProgrammeDateKeys(index, selectedProgramme, selectedChannelIds, true))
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

  if (resultsPanel) {
    resultsPanel.setAttribute('aria-labelledby', `day-tab-${selectedDay}`);
  }

  items.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `day-tab-${item.key}`;
    btn.className = 'day-tab';
    btn.setAttribute('role', 'tab');
    const isSelected = selectedDay === item.key;
    btn.setAttribute('aria-selected', String(isSelected));
    btn.setAttribute('aria-controls', 'results-panel');
    btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    btn.textContent = item.label;

    if (selectedProgramme && item.hasMatch) {
      const dot = document.createElement('span');
      dot.className = 'day-dot';
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot);
    }

    btn.addEventListener('click', () => {
      onSelectDay(item.key);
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
        onSelectDay(nextItem.key);
        const tabs = container.querySelectorAll<HTMLButtonElement>('.day-tab');
        tabs[nextIdx]?.focus();
      }
    });

    container.append(btn);
  });

  if (hadFocus) {
    const selectedBtn = container.querySelector<HTMLButtonElement>(
      '.day-tab[aria-selected="true"]',
    );
    selectedBtn?.focus();
  }
}
