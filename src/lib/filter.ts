import type { BroadcastRecord, ChannelInfo, EpgIndex, ProgrammeIndexEntry } from './types.ts';

export type BroadcastStatus = 'finished' | 'on-now' | 'upcoming';

function buildSelectedChannelIndexSet(
  channels: ChannelInfo[],
  selectedChannelIds: string[],
): Set<number> | null {
  if (selectedChannelIds.length === 0) return null;
  const idSet = new Set(selectedChannelIds);
  const indices = new Set<number>();
  channels.forEach((ch, idx) => {
    if (idSet.has(ch.id)) {
      indices.add(idx);
    }
  });
  return indices;
}

/**
 * Searches programmes with case-insensitive ranking (exact -> prefix -> substring),
 * narrowed to programmes airing on selectedChannelIds when non-empty.
 */
export function searchProgrammes(
  index: EpgIndex,
  query: string,
  selectedChannelIds: string[],
): ProgrammeIndexEntry[] {
  const channelFilter = buildSelectedChannelIndexSet(index.channels, selectedChannelIds);
  const needle = query.trim().toLowerCase();

  const candidates = channelFilter
    ? index.programmes.filter((p) => p.channels.some((cIdx) => channelFilter.has(cIdx)))
    : index.programmes;

  if (!needle) {
    return candidates;
  }

  const exact: ProgrammeIndexEntry[] = [];
  const prefix: ProgrammeIndexEntry[] = [];
  const substring: ProgrammeIndexEntry[] = [];

  for (const prog of candidates) {
    const lower = prog.title.toLowerCase();
    if (lower === needle) {
      exact.push(prog);
    } else if (lower.startsWith(needle)) {
      prefix.push(prog);
    } else if (lower.includes(needle)) {
      substring.push(prog);
    }
  }

  return [...exact, ...prefix, ...substring];
}

/**
 * Filters channels by case-insensitive substring match on channel name.
 */
export function searchChannels(channels: ChannelInfo[], query: string): ChannelInfo[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return channels;
  return channels.filter((ch) => ch.name.toLowerCase().includes(needle));
}

/**
 * Filters a day's broadcasts for a selected programme title and optional channel IDs.
 */
export function filterBroadcasts(
  index: EpgIndex,
  broadcasts: BroadcastRecord[],
  programmeTitle: string,
  selectedChannelIds: string[],
  programmeIdxOverride?: number,
): BroadcastRecord[] {
  const programmeIdx =
    programmeIdxOverride ?? index.programmes.findIndex((p) => p.title === programmeTitle);
  if (programmeIdx === -1) return [];

  const channelFilter = buildSelectedChannelIndexSet(index.channels, selectedChannelIds);

  return broadcasts.filter(
    (b) => b.p === programmeIdx && (!channelFilter || channelFilter.has(b.c)),
  );
}

/**
 * Returns sorted UK date keys (YYYY-MM-DD) where the programme airs,
 * scoped to selectedChannelIds when non-empty.
 */
export function getProgrammeDateKeys(
  index: EpgIndex,
  programmeTitle: string,
  selectedChannelIds: string[] = [],
  strictChannelDates = false,
): string[] {
  const prog = index.programmes.find((p) => p.title === programmeTitle);
  if (!prog) return [];

  const channelFilter = buildSelectedChannelIndexSet(index.channels, selectedChannelIds);
  let dateIndices: number[];

  if (channelFilter) {
    if (!prog.channelDates) {
      dateIndices = strictChannelDates ? [] : prog.dates;
    } else {
      const merged = new Set<number>();
      for (const cIdx of channelFilter) {
        for (const dIdx of prog.channelDates[cIdx] ?? []) {
          merged.add(dIdx);
        }
      }
      dateIndices = [...merged].sort((a, b) => a - b);
    }
  } else {
    dateIndices = prog.dates;
  }

  return dateIndices
    .map((dateIdx) => index.dates[dateIdx])
    .filter((d): d is string => d !== undefined);
}

/**
 * Finds the next available date key after currentDateKey, or falls back to the earliest.
 */
export function findNextAvailableDateKey(
  availableDateKeys: string[],
  currentDateKey: string,
): string | null {
  if (availableDateKeys.length === 0) return null;
  const after = availableDateKeys.find((d) => d > currentDateKey);
  return after ?? availableDateKeys[0] ?? null;
}

/**
 * Computes whether a broadcast is finished, on now, or upcoming.
 */
export function getBroadcastStatus(
  startIso: string,
  stopIso: string,
  now: Date = new Date(),
): BroadcastStatus {
  const nowMs = now.getTime();
  const startMs = new Date(startIso).getTime();
  const stopMs = new Date(stopIso).getTime();

  if (nowMs >= stopMs) return 'finished';
  if (nowMs >= startMs) return 'on-now';
  return 'upcoming';
}
