import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  extractSafeIconUrl,
  formatEpisodeNumber,
  isNonProgrammeTitle,
  isRadioChannel,
  parseEpgXml,
} from '../src/lib/epg-parser.ts';

const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');

describe('isRadioChannel', () => {
  it('identifies known UK radio channels conservatively', () => {
    expect(isRadioChannel('BBC Radio 1')).toBe(true);
    expect(isRadioChannel('Classic FM')).toBe(true);
    expect(isRadioChannel('talkSPORT')).toBe(true);
    expect(isRadioChannel('Absolute Radio')).toBe(true);
    expect(isRadioChannel('Heart 80s')).toBe(true);
    expect(isRadioChannel('Gold Radio')).toBe(true);
  });

  it('does not exclude TV channels including Gold, 4Music, or TV-suffixed names', () => {
    expect(isRadioChannel('CBeebies')).toBe(false);
    expect(isRadioChannel('4Music')).toBe(false);
    expect(isRadioChannel('Gold')).toBe(false);
    expect(isRadioChannel('Music TV')).toBe(false);
    expect(isRadioChannel('BBC One London')).toBe(false);
    expect(isRadioChannel('ITV1')).toBe(false);
  });
});

describe('extractSafeIconUrl', () => {
  it('accepts https URLs and rejects http, private IPv4/IPv6/CGNAT, and single-label hosts', () => {
    expect(extractSafeIconUrl({ '@_src': 'https://images.example.com/a.jpg' })).toBe(
      'https://images.example.com/a.jpg',
    );
    expect(extractSafeIconUrl({ '@_src': 'http://images.example.com/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://localhost/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://192.168.1.10/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://[::ffff:127.0.0.1]/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://[fd00::1]/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://[fe80::1]/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://100.64.0.1/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://router/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://nas.internal/a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'not-a-url' })).toBeUndefined();
  });
});

describe('formatEpisodeNumber', () => {
  it('converts zero-indexed xmltv_ns into 1-based S# E#', () => {
    expect(formatEpisodeNumber([{ '#text': '1.5.', '@_system': 'xmltv_ns' }])).toBe('S2 E6');
    expect(formatEpisodeNumber({ '#text': '0.0.', '@_system': 'xmltv_ns' })).toBe('S1 E1');
    expect(formatEpisodeNumber({ '#text': '.4.', '@_system': 'xmltv_ns' })).toBe('E5');
  });

  it('normalises onscreen episode numbers', () => {
    expect(formatEpisodeNumber({ '#text': 'S02E08', '@_system': 'onscreen' })).toBe('S2 E8');
    expect(formatEpisodeNumber({ '#text': 'Special', '@_system': 'onscreen' })).toBe('Special');
  });

  it('returns undefined when missing or unparseable', () => {
    expect(formatEpisodeNumber(undefined)).toBeUndefined();
    expect(formatEpisodeNumber({ '#text': '...', '@_system': 'xmltv_ns' })).toBeUndefined();
  });
});

describe('parseEpgXml', () => {
  it('parses channels, channelDates, and programmes while excluding radio channels', () => {
    const result = parseEpgXml(fixtureXml, new Date('2026-12-03T09:00:00.000Z'));

    expect(result.index.generatedAt).toBe('2026-12-03T09:00:00.000Z');
    const channelNames = result.index.channels.map((c) => c.name);
    expect(channelNames).toContain('CBeebies');
    expect(channelNames).toContain('4Music');
    expect(channelNames).not.toContain('BBC Radio 1');
    expect(channelNames).not.toContain('Classic FM');

    const peter = result.index.programmes.find((p) => p.title === 'Peter Rabbit');
    expect(peter?.channelDates).toBeDefined();
  });

  it('skips a single malformed programme while keeping valid entries, and aborts if >5% fail', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const xmlWithOneBad = fixtureXml.replace(
      '</tv>',
      `<programme start="20261203120000 +0000" stop="20261203110000 +0000" channel="cbeebies.uk">
        <title>Bad Stop Before Start</title>
      </programme></tv>`,
    );
    expect(() => parseEpgXml(xmlWithOneBad)).toThrow(/Too many malformed/);

    const mostlyValid = `<tv>
      <channel id="c1"><display-name>C1</display-name></channel>
      ${Array.from({ length: 20 }, (_, i) => {
        const hh = String(i).padStart(2, '0');
        return `<programme start="20261203${hh}0000 +0000" stop="20261203${hh}3000 +0000" channel="c1"><title>Show ${i}</title></programme>`;
      }).join('')}
      <programme start="bad-date" stop="20261203230000 +0000" channel="c1"><title>Broken</title></programme>
    </tv>`;

    const parsed = parseEpgXml(mostlyValid);
    expect(parsed.index.programmes).toHaveLength(20);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('decodes built-in XML entities without double-decoding, allows external DOCTYPE, and rejects ENTITY/internal DTD', () => {
    const entityXml = `<!DOCTYPE tv SYSTEM "xmltv.dtd">
    <tv>
      <channel id="c1"><display-name>ITV &amp; Co</display-name></channel>
      <programme start="20261203190000 +0000" stop="20261203200000 +0000" channel="c1">
        <title>Ant &amp; Dec&#39;s Show</title>
        <sub-title>Literal &amp;#39; and Bad &#9999999;</sub-title>
        <desc>Tom &amp; Jerry &quot;Special&quot;</desc>
      </programme>
    </tv>`;
    const parsed = parseEpgXml(entityXml);
    expect(parsed.index.channels[0]?.name).toBe('ITV & Co');
    expect(parsed.index.programmes[0]?.title).toBe("Ant & Dec's Show");
    expect(parsed.days['2026-12-03']?.[0]?.subTitle).not.toBe("Literal ' and Bad ");
    expect(parsed.days['2026-12-03']?.[0]?.subTitle).toContain('Literal &#39;');
    expect(parsed.days['2026-12-03']?.[0]?.desc).toBe('Tom & Jerry "Special"');

    const dtdXml = `<!DOCTYPE tv [<!ENTITY lol "lol">]><tv></tv>`;
    expect(() => parseEpgXml(dtdXml)).toThrow(/ENTITY or internal DTD/);
  });

  it('throws on invalid or empty XMLTV data', () => {
    expect(() => parseEpgXml('<not-tv></not-tv>')).toThrow();
    expect(() => parseEpgXml('')).toThrow();
    expect(() => parseEpgXml('<tv></tv>')).toThrow();
  });

  it('normalises trailing DNS dots before rejecting private/internal icon hosts', () => {
    expect(extractSafeIconUrl({ '@_src': 'https://nas.internal./a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://localhost./a.jpg' })).toBeUndefined();
    expect(extractSafeIconUrl({ '@_src': 'https://example.com/a.jpg' })).toBe(
      'https://example.com/a.jpg',
    );
  });

  it('decodes double-encoded named entities and filters off-air "..programmes start at" entries', () => {
    expect(isNonProgrammeTitle('..programmes start at 7:00am')).toBe(true);
    expect(isNonProgrammeTitle('...Programmes Start At 6pm')).toBe(true);
    expect(isNonProgrammeTitle('Programmes start at 9:00am')).toBe(true);
    expect(isNonProgrammeTitle('News at Ten')).toBe(false);

    const xml = `<tv>
      <channel id="udave.uk"><display-name>U&amp;amp;Dave ja vu</display-name></channel>
      <programme start="20261203020000 +0000" stop="20261203070000 +0000" channel="udave.uk">
        <title>..programmes start at 7:00am</title>
      </programme>
      <programme start="20261203190000 +0000" stop="20261203200000 +0000" channel="udave.uk">
        <title>QI &amp;amp; Friends &amp;constructor;</title>
        <sub-title>Part &amp;amp; Parcel</sub-title>
      </programme>
    </tv>`;

    const result = parseEpgXml(xml, new Date('2026-12-03T10:00:00.000Z'));
    expect(result.index.channels[0]?.name).toBe('U&Dave ja vu');
    expect(result.index.programmes.map((p) => p.title)).toEqual(['QI & Friends &constructor;']);
    expect(result.days['2026-12-03']?.[0]?.subTitle).toBe('Part & Parcel');
  });
});
