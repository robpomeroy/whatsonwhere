const PROGRAMME_KEY = 'whatsonwhere:programme';
const CHANNELS_KEY = 'whatsonwhere:channels';

function getDefaultStorage(): Storage | undefined {
  return typeof window !== 'undefined' ? window.localStorage : undefined;
}

export function loadSavedProgramme(
  storage: Storage | undefined = getDefaultStorage(),
): string | null {
  try {
    const value = storage?.getItem(PROGRAMME_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function saveProgramme(
  title: string | null,
  storage: Storage | undefined = getDefaultStorage(),
): void {
  try {
    if (!storage) return;
    if (title && title.trim()) {
      storage.setItem(PROGRAMME_KEY, title.trim());
    } else {
      storage.removeItem(PROGRAMME_KEY);
    }
  } catch {
    // Ignore storage quota or access errors.
  }
}

export function loadSavedChannels(storage: Storage | undefined = getDefaultStorage()): string[] {
  try {
    const raw = storage?.getItem(CHANNELS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
  } catch {
    return [];
  }
}

export function saveChannels(
  channelIds: string[],
  storage: Storage | undefined = getDefaultStorage(),
): void {
  try {
    if (!storage) return;
    if (channelIds.length > 0) {
      storage.setItem(CHANNELS_KEY, JSON.stringify(channelIds));
    } else {
      storage.removeItem(CHANNELS_KEY);
    }
  } catch {
    // Ignore storage quota or access errors.
  }
}
