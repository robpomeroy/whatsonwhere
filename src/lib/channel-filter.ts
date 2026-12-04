import type { EpgIndex } from './types.ts';

export interface ChannelFilterOptions {
  input: HTMLInputElement;
  clearBtn: HTMLButtonElement;
  chipsEl: HTMLElement;
  listEl: HTMLElement;
  signal: AbortSignal;
  getState: () => {
    index: EpgIndex;
    selectedChannelIds: string[];
  };
  onToggleChannel: (channelId: string) => void;
  onClearChannels: () => void;
}

export interface ChannelFilter {
  rebuildList: () => void;
  sync: () => void;
}

export function setupChannelFilter(opts: ChannelFilterOptions): ChannelFilter {
  const { input, clearBtn, chipsEl, listEl, signal, getState, onToggleChannel, onClearChannels } =
    opts;

  const channelRows: Array<{
    id: string;
    nameLower: string;
    label: HTMLLabelElement;
    checkbox: HTMLInputElement;
  }> = [];

  function rebuildList(): void {
    const { index, selectedChannelIds } = getState();
    channelRows.length = 0;
    listEl.replaceChildren();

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
      checkbox.addEventListener('change', () => onToggleChannel(ch.id), { signal });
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

      listEl.append(label);
      channelRows.push({ id: ch.id, nameLower: ch.name.toLowerCase(), label, checkbox });
    }

    listEl.append(emptyMsg);
  }

  function sync(): void {
    const { index, selectedChannelIds } = getState();
    clearBtn.hidden = selectedChannelIds.length === 0;
    chipsEl.replaceChildren();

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
      removeBtn.addEventListener('click', () => onToggleChannel(ch.id), { signal });

      chip.append(nameSpan, removeBtn);
      chipsEl.append(chip);
    }

    const needle = input.value.trim().toLowerCase();
    let visibleCount = 0;
    for (const row of channelRows) {
      row.checkbox.checked = selectedSet.has(row.id);
      const matches = !needle || row.nameLower.includes(needle);
      row.label.hidden = !matches;
      if (matches) visibleCount += 1;
    }

    const emptyMsg = listEl.querySelector<HTMLElement>('#channel-list-empty');
    if (emptyMsg) {
      emptyMsg.hidden = visibleCount > 0;
    }
  }

  input.addEventListener('input', () => sync(), { signal });
  clearBtn.addEventListener('click', () => onClearChannels(), { signal });

  return { rebuildList, sync };
}
