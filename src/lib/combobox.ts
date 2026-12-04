import { searchProgrammes } from './filter.ts';
import type { EpgIndex } from './types.ts';

const MAX_DROPDOWN_OPTIONS = 80;

export interface ProgrammeComboboxOptions {
  input: HTMLInputElement;
  clearBtn: HTMLButtonElement;
  listbox: HTMLUListElement;
  filterHint: HTMLElement;
  signal: AbortSignal;
  getState: () => {
    index: EpgIndex;
    selectedProgramme: string | null;
    selectedChannelIds: string[];
  };
  onSelect: (title: string | null) => void;
}

export interface ProgrammeCombobox {
  render: () => void;
}

export function setupProgrammeCombobox(opts: ProgrammeComboboxOptions): ProgrammeCombobox {
  const { input, clearBtn, listbox, filterHint, signal, getState, onSelect } = opts;
  let activeOptionIndex = -1;
  let isListboxOpen = false;

  function open(): void {
    isListboxOpen = true;
    input.setAttribute('aria-expanded', 'true');
    listbox.hidden = false;
    render();
  }

  function close(): void {
    isListboxOpen = false;
    activeOptionIndex = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    listbox.hidden = true;
  }

  function updateActiveOption(): void {
    const optionsList = listbox.querySelectorAll<HTMLLIElement>('.listbox-option');
    optionsList.forEach((opt, idx) => {
      const isActive = idx === activeOptionIndex;
      opt.classList.toggle('is-active', isActive);
      if (isActive) {
        input.setAttribute('aria-activedescendant', opt.id);
        opt.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  function render(): void {
    const { index, selectedProgramme, selectedChannelIds } = getState();
    const query = input.value === selectedProgramme ? '' : input.value;
    const matches = searchProgrammes(index, query, selectedChannelIds);

    filterHint.textContent =
      selectedChannelIds.length > 0
        ? `Showing programmes on ${selectedChannelIds.length} selected channel${selectedChannelIds.length === 1 ? '' : 's'}.`
        : 'Searching all Freeview TV channels.';

    clearBtn.hidden = !input.value && !selectedProgramme;
    if (!isListboxOpen) return;

    listbox.replaceChildren();
    const visible = matches.slice(0, MAX_DROPDOWN_OPTIONS);

    if (activeOptionIndex < 0 || activeOptionIndex >= visible.length) {
      activeOptionIndex = -1;
      input.removeAttribute('aria-activedescendant');
    }

    if (visible.length === 0) {
      const li = document.createElement('li');
      li.className = 'listbox-empty';
      li.textContent = 'No matching programmes found.';
      listbox.append(li);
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
        input.setAttribute('aria-activedescendant', li.id);
      }

      const titleSpan = document.createElement('span');
      titleSpan.textContent = prog.title;
      li.append(titleSpan);

      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        close();
        onSelect(prog.title);
      });
      listbox.append(li);
    });

    if (matches.length > MAX_DROPDOWN_OPTIONS) {
      const moreLi = document.createElement('li');
      moreLi.className = 'listbox-empty';
      moreLi.textContent = `Showing first ${MAX_DROPDOWN_OPTIONS} of ${matches.length} programmes — type to narrow results.`;
      listbox.append(moreLi);
    }
  }

  input.addEventListener('focus', () => open(), { signal });
  input.addEventListener(
    'input',
    () => {
      activeOptionIndex = -1;
      open();
    },
    { signal },
  );
  input.addEventListener('blur', () => close(), { signal });
  listbox.addEventListener(
    'mousedown',
    (e) => {
      // Keep focus on input when clicking or dragging the listbox scrollbar.
      e.preventDefault();
    },
    { signal },
  );

  input.addEventListener(
    'keydown',
    (e) => {
      const optionsList = listbox.querySelectorAll<HTMLLIElement>('.listbox-option');
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!isListboxOpen) open();
        const count = listbox.querySelectorAll('.listbox-option').length;
        if (count > 0) {
          activeOptionIndex = (activeOptionIndex + 1) % count;
          updateActiveOption();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isListboxOpen) open();
        const count = listbox.querySelectorAll('.listbox-option').length;
        if (count > 0) {
          activeOptionIndex = (activeOptionIndex - 1 + count) % count;
          updateActiveOption();
        }
      } else if (e.key === 'Enter' && isListboxOpen) {
        e.preventDefault();
        const { selectedProgramme } = getState();
        const hasTypedQuery = input.value.trim() !== '' && input.value !== selectedProgramme;
        const target =
          optionsList[activeOptionIndex] ?? (hasTypedQuery ? optionsList[0] : undefined);
        const text = target?.textContent;
        if (text) {
          close();
          onSelect(text);
        }
      } else if (e.key === 'Escape') {
        close();
      }
    },
    { signal },
  );

  clearBtn.addEventListener(
    'click',
    () => {
      close();
      onSelect(null);
      input.focus();
    },
    { signal },
  );

  return { render };
}
