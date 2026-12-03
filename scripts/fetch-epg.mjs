import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseEpgXml } from '../src/lib/epg-parser.ts';

const DEFAULT_EPG_URL = 'https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml';
const MAX_XML_BYTES = 50 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 60_000;

function loadDotEnvIfPresent() {
  const envPath = path.resolve('.env');
  if (!existsSync(envPath)) return;

  const content = readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    const value = rawValue.replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseArgs(argv) {
  let inputFile;
  let outputDir = 'public/data';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputFile = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--output' && argv[i + 1]) {
      outputDir = argv[i + 1];
      i += 1;
    }
  }
  return { inputFile, outputDir };
}

async function readResponseWithLimit(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (contentLength > maxBytes) {
    throw new Error(`EPG XML exceeds maximum allowed size (${contentLength} > ${maxBytes} bytes).`);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`EPG XML exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error(`EPG XML exceeds maximum allowed size (${maxBytes} bytes).`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString('utf8');
}

async function loadXmlSource(inputFile) {
  if (inputFile) {
    const resolved = path.resolve(inputFile);
    console.log(`Reading EPG XML from ${resolved}`);
    return readFileSync(resolved, 'utf8');
  }

  const rawUrl = process.env.EPG_URL?.trim() || DEFAULT_EPG_URL;
  const parsedUrl = new URL(rawUrl);
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`EPG_URL must use https:// (received ${parsedUrl.protocol})`);
  }

  console.log(`Downloading EPG XML from ${parsedUrl.href}`);
  const response = await fetch(parsedUrl.href, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch EPG XML: HTTP ${response.status} ${response.statusText}`);
  }
  return readResponseWithLimit(response, MAX_XML_BYTES);
}

function acquireLock(lockPath) {
  mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    const fd = openSync(lockPath, 'wx');
    writeFileSync(fd, String(process.pid), 'utf8');
    closeSync(fd);
  } catch {
    throw new Error(`Another fetch-epg process appears to be running (lockfile: ${lockPath}).`);
  }
}

function releaseLock(lockPath) {
  if (existsSync(lockPath)) {
    unlinkSync(lockPath);
  }
}

async function main() {
  loadDotEnvIfPresent();
  const { inputFile, outputDir: rawOutputDir } = parseArgs(process.argv.slice(2));
  const outputDir = path.resolve(rawOutputDir);
  const parentDir = path.dirname(outputDir);
  const lockPath = path.join(parentDir, `.fetch-epg.lock`);

  acquireLock(lockPath);
  const tempDir = path.join(parentDir, `.data-tmp-${process.pid}`);
  const backupDir = path.join(parentDir, `.data-bak-${process.pid}`);

  try {
    const xml = await loadXmlSource(inputFile);
    const { index, days } = parseEpgXml(xml);

    const tempDaysDir = path.join(tempDir, 'days');
    mkdirSync(tempDaysDir, { recursive: true });
    writeFileSync(path.join(tempDir, 'index.json'), JSON.stringify(index), 'utf8');

    for (const [dateKey, broadcasts] of Object.entries(days)) {
      writeFileSync(path.join(tempDaysDir, `${dateKey}.json`), JSON.stringify(broadcasts), 'utf8');
    }

    const hadExisting = existsSync(outputDir);
    if (hadExisting) {
      renameSync(outputDir, backupDir);
    }

    try {
      renameSync(tempDir, outputDir);
    } catch (swapError) {
      if (hadExisting && existsSync(backupDir) && !existsSync(outputDir)) {
        renameSync(backupDir, outputDir);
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

main().catch((error) => {
  console.error('[fetch-epg] Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
