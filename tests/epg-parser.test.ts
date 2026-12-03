import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatEpisodeNumber, isRadioChannel, parseEpgXml } from '../src/lib/epg-parser.ts';

const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');

describe('isRadioChannel', () => {
  it('identifies known UK radio channels conservatively', () => {
    expect(isRadioChannel('bbc-radio-1.uk', 'BBC Radio 1')).toBe(true);
    expect(isRadioChannel('classic-fm.uk', 'Classic FM')).toBe(true);
    expect(isRadioChannel('talksport.uk', 'talkSPORT')).toBe(true);
    expect(isRadioChannel('absolute-radio.uk', 'Absolute Radio')).toBe(true);
    expect(isRadioChannel('heart-80s.uk', 'Heart 80s')).toBe(true);
  });

  it('does not exclude TV channels including music TV channels', () => {
    expect(isRadioChannel('cbeebies.uk', 'CBeebies')).toBe(false);
    expect(isRadioChannel('4music.uk', '4Music')).toBe(false);
    expect(isRadioChannel('bbc1-london.uk', 'BBC One London')).toBe(false);
    expect(isRadioChannel('itv1.uk', 'ITV1')).toBe(false);
  });
});

describe('formatEpisodeNumber', () => {
  it('converts zero-indexed xmltv_ns into 1-based S# E#', () => {
    expect(formatEpisodeNumber([{ '#text': '1.5.', '@_system': 'xmltv_ns' }])).toBe('S2 E6');
    expect(formatEpisodeNumber({ '#text': '0.0.', '@_system': 'xmltv_ns' })).toBe('S1 E1');
  });

  it('normalises onscreen episode numbers', () => {
    expect(formatEpisodeNumber({ '#text': 'S02E08', '@_system': 'onscreen' })).toBe('S2 E8');
  });

  it('returns undefined when missing or unparseable', () => {
    expect(formatEpisodeNumber(undefined)).toBeUndefined();
    expect(formatEpisodeNumber({ '#text': '...', '@_system': 'xmltv_ns' })).toBeUndefined();
  });
});

describe('parseEpgXml', () => {
  it('parses channels and programmes while excluding radio channels', () => {
    const result = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

    expect(result.index.generatedAt).toBe('2026-12-03T09:00:00.000Z');
    const channelNames = result.index.channels.map((c) => c.name);
    expect(channelNames).toContain('CBeebies');
    expect(channelNames).toContain('4Music');
    expect(channelNames).not.toContain('BBC Radio 1');
    expect(channelNames).not.toContain('Classic FM');
    expect(channelNames).not.toContain('talkSPORT');
    expect(channelNames).not.toContain('Absolute Radio');

    const programmeTitles = result.index.programmes.map((p) => p.title);
    expect(programmeTitles).toContain('Peter Rabbit');
    expect(programmeTitles).not.toContain('Radio 1 Breakfast');
    expect(programmeTitles).not.toContain('Morning Classics');
  });

  it('groups broadcasts by UK local date and sorts chronologically', () => {
    const result = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

    expect(result.index.dates).toEqual(['2026-07-15', '2026-12-02', '2026-12-03', '2026-12-04']);

    const dec3 = result.days['2026-12-03'];
    expect(dec3).toBeDefined();
    expect(dec3?.length).toBe(5);
    expect(dec3?.[0]?.start).toBe('2026-12-03T07:35:00.000Z');
    expect(dec3?.[0]?.subTitle).toBe('The Tale of the Greedy Fox');
    expect(dec3?.[0]?.episode).toBe('S2 E6');
    expect(dec3?.[0]?.icon).toBe('https://example.com/posters/peter-rabbit-2.jpg');
  });

  it('throws on invalid or empty XMLTV data', () => {
    expect(() => parseEpgXml('<not-tv></not-tv>')).toThrow();
    expect(() => parseEpgXml('')).toThrow();
  });
});
