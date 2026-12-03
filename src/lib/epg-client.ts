import type { BroadcastRecord, EpgIndex } from './types.ts';

function joinBase(baseUrl: string, relativePath: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
  return `${normalizedBase}${cleanRel}`;
}

export function isValidEpgIndex(value: unknown): value is EpgIndex {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.generatedAt !== 'string' ||
    !Array.isArray(obj.dates) ||
    !Array.isArray(obj.channels) ||
    !Array.isArray(obj.programmes)
  ) {
    return false;
  }

  const validDates = obj.dates.every((d) => typeof d === 'string');
  const validChannels = obj.channels.every(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof (c as Record<string, unknown>).id === 'string' &&
      typeof (c as Record<string, unknown>).name === 'string',
  );
  const validProgrammes = obj.programmes.every(
    (p) =>
      p &&
      typeof p === 'object' &&
      typeof (p as Record<string, unknown>).title === 'string' &&
      Array.isArray((p as Record<string, unknown>).channels) &&
      Array.isArray((p as Record<string, unknown>).dates),
  );

  return validDates && validChannels && validProgrammes;
}

export function isValidBroadcastArray(value: unknown): value is BroadcastRecord[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).p === 'number' &&
      typeof (item as Record<string, unknown>).c === 'number' &&
      typeof (item as Record<string, unknown>).start === 'string' &&
      typeof (item as Record<string, unknown>).stop === 'string',
  );
}

export class EpgClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly dayCache = new Map<string, BroadcastRecord[]>();
  private readonly inFlightDays = new Map<string, Promise<BroadcastRecord[]>>();

  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.fetchFn = fetchFn;
  }

  clearCache(): void {
    this.dayCache.clear();
  }

  async loadIndex(): Promise<EpgIndex> {
    const fetchFn = this.fetchFn;
    const res = await fetchFn(joinBase(this.baseUrl, 'data/index.json'), {
      cache: 'no-cache',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data: unknown = await res.json();
    if (!isValidEpgIndex(data)) {
      throw new Error('Invalid EPG index schema.');
    }
    return data;
  }

  getCachedDay(dateKey: string): BroadcastRecord[] | undefined {
    return this.dayCache.get(dateKey);
  }

  async loadDay(dateKey: string, generatedAt: string): Promise<BroadcastRecord[]> {
    const cached = this.dayCache.get(dateKey);
    if (cached) return cached;

    const existing = this.inFlightDays.get(dateKey);
    if (existing) return existing;

    const url = joinBase(
      this.baseUrl,
      `data/days/${dateKey}.json?v=${encodeURIComponent(generatedAt)}`,
    );

    const fetchFn = this.fetchFn;
    const promise = (async () => {
      const res = await fetchFn(url);
      if (!res.ok) {
        throw new Error(`Failed to load ${dateKey}: HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      if (!isValidBroadcastArray(data)) {
        throw new Error(`Invalid broadcast schema for ${dateKey}`);
      }
      this.dayCache.set(dateKey, data);
      return data;
    })();

    this.inFlightDays.set(dateKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightDays.delete(dateKey);
    }
  }
}
