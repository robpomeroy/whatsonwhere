import { XMLParser } from 'fast-xml-parser';
import { getUkDateKey, parseXmltvTimestamp } from './dates.ts';
import type { BroadcastRecord, ChannelInfo, EpgIndex, ProgrammeIndexEntry } from './types.ts';

interface XmlTextNode {
  '#text'?: string | number;
  '@_system'?: string;
}

interface XmlIconNode {
  '@_src'?: string;
}

interface XmlChannelNode {
  '@_id'?: string;
  'display-name'?: string | XmlTextNode | Array<string | XmlTextNode>;
  icon?: XmlIconNode | XmlIconNode[];
}

interface XmlProgrammeNode {
  '@_start'?: string;
  '@_stop'?: string;
  '@_channel'?: string;
  title?: string | XmlTextNode | Array<string | XmlTextNode>;
  'sub-title'?: string | XmlTextNode | Array<string | XmlTextNode>;
  desc?: string | XmlTextNode | Array<string | XmlTextNode>;
  'episode-num'?: XmlTextNode | XmlTextNode[];
  icon?: XmlIconNode | XmlIconNode[];
}

export interface ParsedEpgData {
  index: EpgIndex;
  days: Record<string, BroadcastRecord[]>;
}

const RADIO_PATTERNS: RegExp[] = [
  /\bradio\b/i,
  /\bfm\b/i,
  /\bdab\b/i,
  /^bbc\s+5\s+live/i,
  /^bbc\s+6\s+music/i,
  /^bbc\s+1xtra/i,
  /^bbc\s+asian\s+network/i,
  /^bbc\s+world\s+service/i,
  /^talksport/i,
  /^talkradio/i,
  /^lbc(?:\s+news)?$/i,
  /^heart(?:\s|$)/i,
  /^capital(?:\s|$)/i,
  /^smooth(?:\s|$)/i,
  /^kiss(?:\s|$)/i,
  /^kerrang/i,
  /^magic(?:\s|$)/i,
  /^virgin\s+radio/i,
  /^planet\s+rock/i,
  /^scala\s+radio/i,
  /^boom\s+radio/i,
  /^times\s+radio/i,
  /^jazz\s+fm/i,
  /^gold(?:\s+radio)?$/i,
];

/**
 * Conservatively identifies UK Freeview digital radio stations so TV channels are preserved.
 */
export function isRadioChannel(id: string, displayName: string): boolean {
  const combined = `${displayName} ${id}`.trim();
  if (/\btv\b/i.test(displayName)) {
    return false;
  }
  return RADIO_PATTERNS.some((pattern) => pattern.test(displayName) || pattern.test(combined));
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function extractText(
  value: string | XmlTextNode | Array<string | XmlTextNode> | undefined,
): string | undefined {
  for (const item of asArray(value)) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) return trimmed;
    } else if (item && item['#text'] !== undefined) {
      const trimmed = String(item['#text']).trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function extractIcon(value: XmlIconNode | XmlIconNode[] | undefined): string | undefined {
  for (const item of asArray(value)) {
    const src = item?.['@_src']?.trim();
    if (src) return src;
  }
  return undefined;
}

/**
 * Formats XMLTV <episode-num> into a readable string such as "S2 E6".
 */
export function formatEpisodeNumber(
  raw: XmlTextNode | XmlTextNode[] | undefined,
): string | undefined {
  const nodes = asArray(raw);
  if (nodes.length === 0) return undefined;

  const xmltvNs = nodes.find((n) => n['@_system'] === 'xmltv_ns');
  if (xmltvNs?.['#text'] !== undefined) {
    const parts = String(xmltvNs['#text']).trim().split('.');
    const seasonRaw = parts[0]?.trim();
    const episodeRaw = parts[1]?.trim();
    const seasonNum = seasonRaw ? Number(seasonRaw.split('/')[0]) : NaN;
    const episodeNum = episodeRaw ? Number(episodeRaw.split('/')[0]) : NaN;

    if (!Number.isNaN(seasonNum) && !Number.isNaN(episodeNum)) {
      return `S${seasonNum + 1} E${episodeNum + 1}`;
    }
    if (!Number.isNaN(episodeNum)) {
      return `E${episodeNum + 1}`;
    }
  }

  const onscreen =
    nodes.find((n) => n['@_system'] === 'onscreen') ??
    nodes.find((n) => n['@_system'] !== 'xmltv_ns');
  if (onscreen?.['#text'] !== undefined) {
    const text = String(onscreen['#text']).trim();
    const seMatch = /^S?0*(\d+)\s*[xE]0*(\d+)$/i.exec(text);
    if (seMatch) {
      return `S${Number(seMatch[1])} E${Number(seMatch[2])}`;
    }
    if (text) return text;
  }

  return undefined;
}

/**
 * Parses an XMLTV string into pre-indexed JSON structures for static hosting.
 */
export function parseEpgXml(xmlContent: string, now: Date = new Date()): ParsedEpgData {
  if (!xmlContent.trim()) {
    throw new Error('EPG XML content is empty.');
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
    parseTagValue: false,
  });

  const parsed = parser.parse(xmlContent) as {
    tv?: {
      channel?: XmlChannelNode | XmlChannelNode[];
      programme?: XmlProgrammeNode | XmlProgrammeNode[];
    };
  };

  if (!parsed?.tv) {
    throw new Error('Invalid XMLTV document: missing <tv> root element.');
  }

  const channels: ChannelInfo[] = [];
  const channelIndexById = new Map<string, number>();

  for (const ch of asArray(parsed.tv.channel)) {
    const id = ch['@_id']?.trim();
    const name = extractText(ch['display-name']);
    if (!id || !name) continue;
    if (isRadioChannel(id, name)) continue;
    if (channelIndexById.has(id)) continue;

    const icon = extractIcon(ch.icon);
    channelIndexById.set(id, channels.length);
    channels.push(icon ? { id, name, icon } : { id, name });
  }

  channels.sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  channelIndexById.clear();
  channels.forEach((ch, idx) => channelIndexById.set(ch.id, idx));

  const rawProgrammes = asArray(parsed.tv.programme);
  const programmeTitleSet = new Map<string, { channels: Set<number>; dateKeys: Set<string> }>();
  const dateSet = new Set<string>();
  const broadcastsByDate = new Map<string, Array<Omit<BroadcastRecord, 'p'> & { title: string }>>();

  for (const prog of rawProgrammes) {
    const channelId = prog['@_channel']?.trim();
    const startRaw = prog['@_start']?.trim();
    const stopRaw = prog['@_stop']?.trim();
    const title = extractText(prog.title);

    if (!channelId || !startRaw || !stopRaw || !title) continue;
    const channelIdx = channelIndexById.get(channelId);
    if (channelIdx === undefined) continue;

    const start = parseXmltvTimestamp(startRaw);
    const stop = parseXmltvTimestamp(stopRaw);
    const dateKey = getUkDateKey(start);

    dateSet.add(dateKey);

    let meta = programmeTitleSet.get(title);
    if (!meta) {
      meta = { channels: new Set(), dateKeys: new Set() };
      programmeTitleSet.set(title, meta);
    }
    meta.channels.add(channelIdx);
    meta.dateKeys.add(dateKey);

    const subTitle = extractText(prog['sub-title']);
    const desc = extractText(prog.desc);
    const episode = formatEpisodeNumber(prog['episode-num']);
    const icon = extractIcon(prog.icon);

    const record: Omit<BroadcastRecord, 'p'> & { title: string } = {
      title,
      c: channelIdx,
      start,
      stop,
      ...(subTitle ? { subTitle } : {}),
      ...(desc ? { desc } : {}),
      ...(episode ? { episode } : {}),
      ...(icon ? { icon } : {}),
    };

    const list = broadcastsByDate.get(dateKey) ?? [];
    list.push(record);
    broadcastsByDate.set(dateKey, list);
  }

  const dates = [...dateSet].sort();
  const dateIndexByKey = new Map<string, number>();
  dates.forEach((d, idx) => dateIndexByKey.set(d, idx));

  const sortedTitles = [...programmeTitleSet.keys()].sort((a, b) => a.localeCompare(b, 'en-GB'));
  const programmeIndexByTitle = new Map<string, number>();
  const programmes: ProgrammeIndexEntry[] = sortedTitles.map((title, idx) => {
    programmeIndexByTitle.set(title, idx);
    const meta = programmeTitleSet.get(title)!;
    return {
      title,
      channels: [...meta.channels].sort((a, b) => a - b),
      dates: [...meta.dateKeys].map((d) => dateIndexByKey.get(d)!).sort((a, b) => a - b),
    };
  });

  const days: Record<string, BroadcastRecord[]> = {};
  for (const dateKey of dates) {
    const records = (broadcastsByDate.get(dateKey) ?? []).map(({ title, ...rest }) => ({
      p: programmeIndexByTitle.get(title)!,
      ...rest,
    }));
    records.sort((a, b) => a.start.localeCompare(b.start));
    days[dateKey] = records;
  }

  if (channels.length === 0 || programmes.length === 0) {
    throw new Error('Parsed EPG data contains no TV channels or programmes.');
  }

  return {
    index: {
      generatedAt: now.toISOString(),
      dates,
      channels,
      programmes,
    },
    days,
  };
}
