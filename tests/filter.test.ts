import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEpgXml } from '../src/lib/epg-parser.ts';
import {
  filterBroadcasts,
  findNextAvailableDateKey,
  getBroadcastStatus,
  getProgrammeDateKeys,
  searchChannels,
  searchProgrammes,
} from '../src/lib/filter.ts';

const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');
const parsed = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

describe('searchProgrammes', () => {
  it('ranks exact, prefix, and substring matches in order', () => {
    const customIndex = {
      ...parsed.index,
      programmes: [
        { title: 'My Bluey Special', channels: [0], dates: [0] },
        { title: 'Bluey and Friends', channels: [0], dates: [0] },
        { title: 'Bluey', channels: [0], dates: [0] },
      ],
    };
    const results = searchProgrammes(customIndex, 'bluey', []);
    expect(results.map((p) => p.title)).toEqual(['Bluey', 'Bluey and Friends', 'My Bluey Special']);
  });

  it('narrows programme list when channels are selected', () => {
    const allResults = searchProgrammes(parsed.index, '', []);
    expect(allResults.map((p) => p.title)).toContain('BBC News at Six');

    const cbeebiesOnly = searchProgrammes(parsed.index, '', ['cbeebies.uk']);
    expect(cbeebiesOnly.map((p) => p.title)).toEqual(['Bluey', 'Peter Rabbit']);
  });
});

describe('searchChannels', () => {
  it('filters channels case-insensitively', () => {
    const results = searchChannels(parsed.index.channels, 'bbc');
    expect(results.map((c) => c.name)).toEqual(['BBC One London', 'CBBC']);
    expect(searchChannels(parsed.index.channels, '')).toHaveLength(parsed.index.channels.length);
  });
});

describe('filterBroadcasts', () => {
  it('returns chronological broadcasts for a programme on a given day', () => {
    const dec3 = parsed.days['2026-12-03'] ?? [];
    const results = filterBroadcasts(parsed.index, dec3, 'Peter Rabbit', []);
    expect(results).toHaveLength(2);
    expect(results[0]?.subTitle).toBe('The Tale of the Greedy Fox');
    expect(results[1]?.subTitle).toBe('The Tale of the Secret Treehouse');
    expect(filterBroadcasts(parsed.index, dec3, 'Missing Show', [])).toEqual([]);
  });

  it('filters out broadcasts not on selected channels', () => {
    const dec3 = parsed.days['2026-12-03'] ?? [];
    const results = filterBroadcasts(parsed.index, dec3, 'Peter Rabbit', ['bbc1-london.uk']);
    expect(results).toHaveLength(0);
  });
});

describe('getProgrammeDateKeys', () => {
  it('returns sorted UK date keys scoped to selected channels', () => {
    expect(getProgrammeDateKeys(parsed.index, 'Peter Rabbit')).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(getProgrammeDateKeys(parsed.index, 'Peter Rabbit', ['bbc1-london.uk'])).toEqual([]);
    expect(getProgrammeDateKeys(parsed.index, 'Nonexistent Show')).toEqual([]);
  });

  it('respects strictChannelDates when channelDates is absent', () => {
    const noChannelDates = {
      ...parsed.index,
      programmes: parsed.index.programmes.map(({ title, channels, dates }) => ({
        title,
        channels,
        dates,
      })),
    };
    expect(getProgrammeDateKeys(noChannelDates, 'Peter Rabbit', ['cbeebies.uk'])).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(getProgrammeDateKeys(noChannelDates, 'Peter Rabbit', ['cbeebies.uk'], true)).toEqual([]);
  });
});

describe('findNextAvailableDateKey', () => {
  it('returns the next date after current, or the earliest date if none after', () => {
    const keys = ['2026-12-02', '2026-12-04', '2026-12-05'];
    expect(findNextAvailableDateKey(keys, '2026-12-03')).toBe('2026-12-04');
    expect(findNextAvailableDateKey(keys, '2026-12-06')).toBe('2026-12-02');
    expect(findNextAvailableDateKey([], '2026-12-03')).toBeNull();
  });
});

describe('getBroadcastStatus', () => {
  it('identifies finished, on-now, and upcoming broadcasts', () => {
    const start = '2026-12-03T09:00:00.000Z';
    const stop = '2026-12-03T09:30:00.000Z';

    expect(getBroadcastStatus(start, stop, new Date('2026-12-03T08:59:00.000Z'))).toBe('upcoming');
    expect(getBroadcastStatus(start, stop, new Date('2026-12-03T09:15:00.000Z'))).toBe('on-now');
    expect(getBroadcastStatus(start, stop, new Date('2026-12-03T09:30:00.000Z'))).toBe('finished');
  });
});
