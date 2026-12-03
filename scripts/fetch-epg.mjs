import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseEpgXml } from '../src/lib/epg-parser.ts';

const DEFAULT_EPG_URL = 'https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml';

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
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputFile = argv[i + 1];
      i += 1;
    }
  }
  return { inputFile };
}

async function loadXmlSource(inputFile) {
  if (inputFile) {
    const resolved = path.resolve(inputFile);
    console.log(`Reading EPG XML from ${resolved}`);
    return readFileSync(resolved, 'utf8');
  }

  const url = process.env.EPG_URL?.trim() || DEFAULT_EPG_URL;
  console.log(`Downloading EPG XML from ${url}`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch EPG XML: HTTP ${response.status} ${response.statusText}`);
  }
  return response.text();
}

async function main() {
  loadDotEnvIfPresent();
  const { inputFile } = parseArgs(process.argv.slice(2));
  const xml = await loadXmlSource(inputFile);
  const { index, days } = parseEpgXml(xml);

  const outputDir = path.resolve('public/data');
  const tempDir = path.resolve(`public/.data-tmp-${process.pid}`);
  const tempDaysDir = path.join(tempDir, 'days');

  try {
    mkdirSync(tempDaysDir, { recursive: true });
    writeFileSync(path.join(tempDir, 'index.json'), JSON.stringify(index), 'utf8');

    for (const [dateKey, broadcasts] of Object.entries(days)) {
      writeFileSync(path.join(tempDaysDir, `${dateKey}.json`), JSON.stringify(broadcasts), 'utf8');
    }

    if (existsSync(outputDir)) {
      rmSync(outputDir, { recursive: true, force: true });
    }
    renameSync(tempDir, outputDir);

    console.log(
      `EPG data written: ${index.channels.length} TV channels, ${index.programmes.length} programmes, ${index.dates.length} days.`,
    );
  } catch (error) {
    if (existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
    throw error;
  }
}

main().catch((error) => {
  console.error('[fetch-epg] Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
