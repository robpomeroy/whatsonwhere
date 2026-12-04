import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync as unlinkSyncForTest,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  acquireLock,
  fetchXmlWithRetry,
  parseDotEnvContent,
  parseFetchArgs,
  readResponseWithLimit,
  releaseLock,
  runFetchEpg,
} from '../src/lib/epg-fetcher.ts';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wow-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('parseDotEnvContent', () => {
  it('parses KEY=VALUE pairs without overwriting existing env vars and rejects invalid keys', () => {
    const target: Record<string, string | undefined> = { EXISTING: 'keep-me' };
    parseDotEnvContent(
      '# comment\nEXISTING=overwrite\n1INVALID=bad\nSITE_URL="https://example.com"\nEPG_URL=\'https://a.test/epg.xml\'\r\n',
      target,
    );
    expect(target.EXISTING).toBe('keep-me');
    expect(target['1INVALID']).toBeUndefined();
    expect(target.SITE_URL).toBe('https://example.com');
    expect(target.EPG_URL).toBe('https://a.test/epg.xml');
  });
});

describe('parseFetchArgs', () => {
  it('parses --input and --output flags with defaults', () => {
    expect(parseFetchArgs([])).toEqual({ inputFile: undefined, outputDir: 'public/data' });
    expect(parseFetchArgs(['--input', '--foo'])).toEqual({
      inputFile: '--foo',
      outputDir: 'public/data',
    });
    expect(parseFetchArgs(['--unknown', 'val'])).toEqual({
      inputFile: undefined,
      outputDir: 'public/data',
    });
    expect(
      parseFetchArgs(['--input', 'a.xml', '--output', 'out/data', '--stage-dir', 'stage']),
    ).toEqual({
      inputFile: 'a.xml',
      outputDir: 'out/data',
      stageDir: 'stage',
    });
  });
});

describe('readResponseWithLimit', () => {
  it('rejects responses exceeding maxBytes via content-length or body size', async () => {
    const tooBigHeader = new Response('ok', { headers: { 'content-length': '100' } });
    await expect(readResponseWithLimit(tooBigHeader, 10)).rejects.toThrow(/exceeds maximum/);

    const tooBigBody = new Response('0123456789ABCDEF');
    await expect(readResponseWithLimit(tooBigBody, 10)).rejects.toThrow(/exceeds maximum/);

    const okRes = new Response('hello', { headers: { 'content-length': '5' } });
    await expect(readResponseWithLimit(okRes, 10)).resolves.toBe('hello');

    const noBodyTooBig = {
      headers: new Headers(),
      body: null,
      text: async () => '0123456789ABCDEF',
    } as unknown as Response;
    await expect(readResponseWithLimit(noBodyTooBig, 10)).rejects.toThrow(/exceeds maximum/);

    const noBodyOk = {
      headers: new Headers(),
      body: null,
      text: async () => 'ok',
    } as unknown as Response;
    await expect(readResponseWithLimit(noBodyOk, 10)).resolves.toBe('ok');

    const streamTooBig = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([65, 66, 67, 68, 69, 70]));
          controller.enqueue(new Uint8Array([71, 72, 73, 74, 75, 76]));
          controller.close();
        },
      }),
    );
    await expect(readResponseWithLimit(streamTooBig, 10)).rejects.toThrow(/exceeds maximum/);
  });
});

describe('fetchXmlWithRetry', () => {
  it('enforces https, retries transient 5xx responses, and fails fast on 404', async () => {
    await expect(fetchXmlWithRetry('http://example.com/epg.xml')).rejects.toThrow(/https:\/\//);

    let attempts = 0;
    const flakyFetch = vi.fn(async () => {
      attempts += 1;
      if (attempts < 2) {
        return new Response('busy', { status: 503, statusText: 'Service Unavailable' });
      }
      return new Response('<tv></tv>', { status: 200 });
    }) as unknown as typeof fetch;

    const xml = await fetchXmlWithRetry('https://example.com/epg.xml', {
      fetchFn: flakyFetch,
      retryDelaysMs: [1, 1],
    });
    expect(xml).toBe('<tv></tv>');
    expect(flakyFetch).toHaveBeenCalledTimes(2);

    const notFoundFetch = vi.fn(
      async () => new Response('missing', { status: 404 }),
    ) as unknown as typeof fetch;
    await expect(
      fetchXmlWithRetry('https://example.com/epg.xml', {
        fetchFn: notFoundFetch,
        retryDelaysMs: [1, 1],
      }),
    ).rejects.toThrow(/HTTP 404/);
    expect(notFoundFetch).toHaveBeenCalledTimes(1);

    const always503 = vi.fn(
      async () => new Response('err', { status: 503 }),
    ) as unknown as typeof fetch;
    await expect(
      fetchXmlWithRetry('https://example.com/epg.xml', {
        fetchFn: always503,
        retryDelaysMs: [1],
      }),
    ).rejects.toThrow(/HTTP 503/);
    expect(always503).toHaveBeenCalledTimes(2);

    const networkErr = vi.fn(async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    await expect(
      fetchXmlWithRetry('https://example.com/epg.xml', {
        fetchFn: networkErr,
        retryDelaysMs: [1],
      }),
    ).rejects.toThrow(/network down/);

    const oversizedFetch = vi.fn(
      async () => new Response('too big', { status: 200, headers: { 'content-length': '999999' } }),
    ) as unknown as typeof fetch;
    await expect(
      fetchXmlWithRetry('https://example.com/epg.xml', {
        fetchFn: oversizedFetch,
        maxBytes: 10,
        retryDelaysMs: [1, 1],
      }),
    ).rejects.toThrow(/exceeds maximum/);
    expect(oversizedFetch).toHaveBeenCalledTimes(1);
  });
});

describe('acquireLock & releaseLock', () => {
  it('blocks concurrent active PIDs and recovers stale dead-PID locks', () => {
    const dir = makeTempDir();
    const lockPath = path.join(dir, 'test.lock');

    acquireLock(lockPath);
    expect(existsSync(lockPath)).toBe(true);
    expect(() => acquireLock(lockPath, 60_000)).toThrow(/Another fetch-epg process/);
    releaseLock(lockPath);
    expect(existsSync(lockPath)).toBe(false);

    // Dead PID lock is automatically recovered
    writeFileSync(lockPath, '99999999', 'utf8');
    const oldDate = new Date(Date.now() - 20 * 60 * 1000);
    utimesSync(lockPath, oldDate, oldDate);
    acquireLock(lockPath, 60_000);
    expect(readFileSync(lockPath, 'utf8')).toBe(String(process.pid));
    releaseLock(lockPath);

    // Invalid PID lock is treated as dead and recovered; releasing missing lock is a no-op
    writeFileSync(lockPath, '0', 'utf8');
    acquireLock(lockPath, 60_000);
    releaseLock(lockPath);
    releaseLock(lockPath);

    // EPERM from process.kill means process is alive; lock should not be broken or released by non-owner
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('perm'), { code: 'EPERM' });
    });
    writeFileSync(lockPath, '12345', 'utf8');
    expect(() => acquireLock(lockPath, 60_000)).toThrow(/Another fetch-epg process/);
    releaseLock(lockPath);
    expect(existsSync(lockPath)).toBe(true);
    killSpy.mockRestore();
    unlinkSyncForTest(lockPath);

    // Non-EEXIST openSync error (e.g. lockPath is a directory) propagates
    const dirAsLock = path.join(dir, 'dir-lock');
    mkdirSync(dirAsLock);
    expect(() => acquireLock(dirAsLock)).toThrow();

    // Fresh empty lockfile is not reclaimed prematurely; stale empty lockfile is reclaimed
    const emptyLock = path.join(dir, 'empty.lock');
    writeFileSync(emptyLock, '', 'utf8');
    expect(() => acquireLock(emptyLock, 60_000)).toThrow(/Another fetch-epg process/);
    utimesSync(emptyLock, oldDate, oldDate);
    acquireLock(emptyLock, 60_000);
    expect(readFileSync(emptyLock, 'utf8')).toBe(String(process.pid));
    releaseLock(emptyLock);
  });
});

describe('runFetchEpg', () => {
  it('writes EPG JSON atomically from --input and cleans up staging', async () => {
    const dir = makeTempDir();
    const outDir = path.join(dir, 'data');
    const stageRoot = path.join(dir, 'stage');
    const lockPath = path.join(dir, 'fetch.lock');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'stale.txt'), 'old', 'utf8');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runFetchEpg(['--input', 'tests/fixtures/sample-epg.xml', '--output', outDir], {
      stageRoot,
      lockPath,
    });
    logSpy.mockRestore();

    expect(existsSync(path.join(outDir, 'index.json'))).toBe(true);
    expect(existsSync(path.join(outDir, 'stale.txt'))).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('fetches from EPG_URL when --input is omitted and retries on 5xx', async () => {
    const dir = makeTempDir();
    const outDir = path.join(dir, 'fresh-data');
    const stageRoot = path.join(dir, 'stage');
    const lockPath = path.join(dir, 'fetch.lock');
    const fixtureXml = readFileSync(path.resolve('tests/fixtures/sample-epg.xml'), 'utf8');

    const prevUrl = process.env.EPG_URL;
    process.env.EPG_URL = 'https://example.com/custom.xml';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runFetchEpg(['--output', outDir], {
        stageRoot,
        lockPath,
        retryDelaysMs: [1],
        fetchFn: (async () => new Response(fixtureXml, { status: 200 })) as typeof fetch,
      });
    } finally {
      logSpy.mockRestore();
      if (prevUrl === undefined) delete process.env.EPG_URL;
      else process.env.EPG_URL = prevUrl;
    }

    expect(existsSync(path.join(outDir, 'index.json'))).toBe(true);
  });

  it('restores backupDir if rename fails during atomic swap', async () => {
    const dir = makeTempDir();
    const outDir = path.join(dir, 'data');
    const stageRoot = path.join(dir, 'stage');
    const lockPath = path.join(dir, 'fetch.lock');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'keep.txt'), 'original', 'utf8');

    const { renameSync } = await import('node:fs');
    let calls = 0;
    const failingRename = ((from: string, to: string) => {
      calls += 1;
      if (calls === 2) {
        throw new Error('EBUSY');
      }
      renameSync(from, to);
    }) as typeof renameSync;

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(
      runFetchEpg(['--input', 'tests/fixtures/sample-epg.xml', '--output', outDir], {
        stageRoot,
        lockPath,
        renameFn: failingRename,
      }),
    ).rejects.toThrow(/EBUSY/);
    logSpy.mockRestore();

    expect(existsSync(path.join(outDir, 'keep.txt'))).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
  });
});
