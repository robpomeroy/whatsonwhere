import type { BroadcastRecord, EpgIndex } from './types.ts';

const REQUEST_TIMEOUT_MS = 15_000;

function joinBase(baseUrl: string, relativePath: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
  return `${normalizedBase}${cleanRel}`;
}

function createTimeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    : undefined;
}

function isValidIndexArray(value: unknown, length: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < length)
  );
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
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

  const dateCount = obj.dates.length;
  const channelCount = obj.channels.length;
  const validDates = obj.dates.every((d) => typeof d === 'string');
  const validChannels = obj.channels.every(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof (c as Record<string, unknown>).id === 'string' &&
      typeof (c as Record<string, unknown>).name === 'string',
  );
  const validProgrammes = obj.programmes.every((p) => {
    if (!p || typeof p !== 'object') return false;
    const prog = p as Record<string, unknown>;
    if (
      typeof prog.title !== 'string' ||
      !isValidIndexArray(prog.channels, channelCount) ||
      !isValidIndexArray(prog.dates, dateCount)
    ) {
      return false;
    }
    if (prog.channelDates !== undefined) {
      if (
        !prog.channelDates ||
        typeof prog.channelDates !== 'object' ||
        Array.isArray(prog.channelDates)
      ) {
        return false;
      }
      for (const vals of Object.values(prog.channelDates as Record<string, unknown>)) {
        if (!isValidIndexArray(vals, dateCount)) return false;
      }
    }
    return true;
  });

  return validDates && validChannels && validProgrammes;
}

export function isValidBroadcastArray(value: unknown): value is BroadcastRecord[] {
  if (!Array.isArray(value)) return false;
  return value.every((item) => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Record<string, unknown>;
    return (
      typeof rec.p === 'number' &&
      typeof rec.c === 'number' &&
      typeof rec.start === 'string' &&
      typeof rec.stop === 'string' &&
      isOptionalString(rec.subTitle) &&
      isOptionalString(rec.desc) &&
      isOptionalString(rec.episode) &&
      isOptionalString(rec.icon)
    );
  });
}

export class EpgClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly dayCache = new Map<string, BroadcastRecord[]>();
  private readonly inFlightDays = new Map<string, Promise<BroadcastRecord[]>>();
  private cacheEpoch = 0;

  constructor(baseUrl: string, fetchFn: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.fetchFn = fetchFn;
  }

  clearCache(): void {
    this.cacheEpoch += 1;
    this.dayCache.clear();
  }

  async loadIndex(): Promise<EpgIndex> {
    const fetchFn = this.fetchFn;
    const signal = createTimeoutSignal();
    const res = await fetchFn(joinBase(this.baseUrl, 'data/index.json'), {
      cache: 'no-cache',
      ...(signal ? { signal } : {}),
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

    const requestEpoch = this.cacheEpoch;
    const inFlightKey = `${requestEpoch}:${dateKey}:${generatedAt}`;
    const existing = this.inFlightDays.get(inFlightKey);
    if (existing) return existing;

    const url = joinBase(
      this.baseUrl,
      `data/days/${dateKey}.json?v=${encodeURIComponent(generatedAt)}`,
    );

    const fetchFn = this.fetchFn;
    const signal = createTimeoutSignal();
    const promise = (async () => {
      const res = await fetchFn(url, signal ? { signal } : undefined);
      if (!res.ok) {
        throw new Error(`Failed to load ${dateKey}: HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      if (!isValidBroadcastArray(data)) {
        throw new Error(`Invalid broadcast schema for ${dateKey}`);
      }
      if (requestEpoch === this.cacheEpoch) {
        this.dayCache.set(dateKey, data);
      }
      return data;
    })();

    this.inFlightDays.set(inFlightKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightDays.delete(inFlightKey);
    }
  }
}
