import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseEpgXml } from './epg-parser.ts';

export const DEFAULT_EPG_URL =
  'https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml';
export const MAX_XML_BYTES = 50 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 60_000;
const STALE_LOCK_MS = 15 * 60 * 1000;

export class NonRetryableFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableFetchError';
  }
}

export function parseDotEnvContent(
  content: string,
  targetEnv: Record<string, string | undefined> = process.env,
): void {
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    const value = rawValue.replace(/^["']|["']$/g, '');
    if (!(key in targetEnv)) {
      targetEnv[key] = value;
    }
  }
}

export function parseFetchArgs(argv: string[]): {
  inputFile?: string;
  outputDir: string;
  stageDir?: string;
} {
  let inputFile: string | undefined;
  let outputDir = 'public/data';
  let stageDir: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputFile = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--output' && argv[i + 1]) {
      outputDir = argv[i + 1]!;
      i += 1;
    } else if (argv[i] === '--stage-dir' && argv[i + 1]) {
      stageDir = argv[i + 1];
      i += 1;
    }
  }
  return { inputFile, outputDir, stageDir };
}

export async function readResponseWithLimit(
  response: Response,
  maxBytes: number = MAX_XML_BYTES,
): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (contentLength > maxBytes) {
    throw new NonRetryableFetchError(
      `EPG XML exceeds maximum allowed size (${contentLength} > ${maxBytes} bytes).`,
    );
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new NonRetryableFetchError(`EPG XML exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new NonRetryableFetchError(`EPG XML exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export interface FetchRetryOptions {
  fetchFn?: typeof fetch;
  retryDelaysMs?: number[];
  maxBytes?: number;
  timeoutMs?: number;
}

export async function fetchXmlWithRetry(
  rawUrl: string,
  options: FetchRetryOptions = {},
): Promise<string> {
  const parsedUrl = new URL(rawUrl);
  if (parsedUrl.protocol !== 'https:') {
    throw new NonRetryableFetchError(`EPG_URL must use https:// (received ${parsedUrl.protocol})`);
  }

  const fetchFn = options.fetchFn ?? fetch;
  const retryDelaysMs = options.retryDelaysMs ?? [2000, 5000, 10000];
  const maxBytes = options.maxBytes ?? MAX_XML_BYTES;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const response = await fetchFn(parsedUrl.href, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) {
        return await readResponseWithLimit(response, maxBytes);
      }
      const isRetryable = response.status >= 500 || response.status === 429;
      if (!isRetryable) {
        throw new NonRetryableFetchError(
          `Failed to fetch EPG XML: HTTP ${response.status} ${response.statusText}`,
        );
      }
      throw new Error(`Failed to fetch EPG XML: HTTP ${response.status} ${response.statusText}`);
    } catch (error) {
      if (error instanceof NonRetryableFetchError || attempt === retryDelaysMs.length) {
        throw error;
      }
      lastError = error;
    }

    const delay = retryDelaysMs[attempt] ?? 2000;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  throw lastError;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

export function acquireLock(
  lockPath: string = path.resolve('.epg-stage', 'fetch-epg.lock'),
  staleMs: number = STALE_LOCK_MS,
): void {
  mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, String(process.pid), 'utf8');
      closeSync(fd);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        throw error;
      }
      if (attempt === 0) {
        try {
          const content = readFileSync(lockPath, 'utf8').trim();
          const ageMs = Date.now() - statSync(lockPath).mtimeMs;
          const isStale =
            content === '' ? ageMs > staleMs : !isProcessAlive(Number(content)) || ageMs > staleMs;
          if (isStale) {
            unlinkSync(lockPath);
            continue;
          }
        } catch (staleError) {
          if ((staleError as NodeJS.ErrnoException)?.code === 'ENOENT') {
            continue;
          }
          throw staleError;
        }
      }
      throw new Error(`Another fetch-epg process appears to be running (lockfile: ${lockPath}).`, {
        cause: error,
      });
    }
  }
}

export function releaseLock(lockPath: string = path.resolve('.epg-stage', 'fetch-epg.lock')): void {
  if (!existsSync(lockPath)) return;
  try {
    const ownerPid = readFileSync(lockPath, 'utf8').trim();
    if (ownerPid === String(process.pid)) {
      unlinkSync(lockPath);
    }
  } catch {
    // Ignore if already removed by another process.
  }
}

export async function runFetchEpg(
  argv: string[],
  options: FetchRetryOptions & {
    stageRoot?: string;
    lockPath?: string;
    renameFn?: typeof renameSync;
  } = {},
): Promise<void> {
  const rename = options.renameFn ?? renameSync;
  const envPath = path.resolve('.env');
  if (existsSync(envPath)) {
    parseDotEnvContent(readFileSync(envPath, 'utf8'));
  }

  const { inputFile, outputDir: rawOutputDir, stageDir } = parseFetchArgs(argv);
  const outputDir = path.resolve(rawOutputDir);
  const stageRoot = options.stageRoot ?? path.resolve(stageDir ?? '.epg-stage');
  const lockPath = options.lockPath ?? path.join(stageRoot, 'fetch-epg.lock');

  acquireLock(lockPath);
  const tempDir = path.join(stageRoot, `tmp-${process.pid}`);
  const backupDir = path.join(stageRoot, `bak-${process.pid}`);

  try {
    let xml: string;
    if (inputFile) {
      const resolved = path.resolve(inputFile);
      console.log(`Reading EPG XML from ${resolved}`);
      xml = readFileSync(resolved, 'utf8');
    } else {
      const rawUrl = process.env.EPG_URL?.trim() || DEFAULT_EPG_URL;
      console.log(`Downloading EPG XML from ${rawUrl}`);
      xml = await fetchXmlWithRetry(rawUrl, options);
    }

    const { index, days } = parseEpgXml(xml);
    const tempDaysDir = path.join(tempDir, 'days');
    mkdirSync(tempDaysDir, { recursive: true });
    writeFileSync(path.join(tempDir, 'index.json'), JSON.stringify(index), 'utf8');

    for (const [dateKey, broadcasts] of Object.entries(days)) {
      writeFileSync(path.join(tempDaysDir, `${dateKey}.json`), JSON.stringify(broadcasts), 'utf8');
    }

    mkdirSync(path.dirname(outputDir), { recursive: true });
    const hadExisting = existsSync(outputDir);
    if (hadExisting) {
      rename(outputDir, backupDir);
    }

    try {
      rename(tempDir, outputDir);
    } catch (swapError) {
      if (hadExisting && existsSync(backupDir) && !existsSync(outputDir)) {
        rename(backupDir, outputDir);
      }
      throw swapError;
    }

    if (existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }

    console.log(
      `EPG data written: ${index.channels.length} TV channels, ${index.programmes.length} programmes, ${index.dates.length} days.`,
    );
  } finally {
    if (existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
    releaseLock(lockPath);
  }
}
