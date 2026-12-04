import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

function runStep(label, args, extraEnv = {}) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(npmCmd, args, {
    stdio: 'inherit',
    shell: isWindows,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      ...extraEnv,
    },
  });

  if (result.status !== 0) {
    throw new Error(`[QA FAILED] ${label} (exit code ${result.status ?? 1})`);
  }
}

const fixturePath = path.resolve('tests/fixtures/sample-epg.xml');
const publicDir = path.resolve('public');
const qaPublicDir = path.resolve('.qa-public');
const qaDistDir = path.resolve('.qa-dist');

try {
  runStep('Type check (astro check & tsc)', ['run', 'typecheck']);
  runStep('JavaScript / TypeScript / Astro lint', ['run', 'lint:js']);
  runStep('CSS lint', ['run', 'lint:css']);
  runStep('Formatting check', ['run', 'format:check']);
  runStep('Tests & coverage', ['run', 'test:coverage']);

  mkdirSync(qaPublicDir, { recursive: true });
  if (existsSync(publicDir)) {
    for (const entry of readdirSync(publicDir, { withFileTypes: true })) {
      if (entry.isFile()) {
        copyFileSync(path.join(publicDir, entry.name), path.join(qaPublicDir, entry.name));
      }
    }
  }

  if (existsSync(fixturePath) && existsSync(path.resolve('scripts/fetch-epg.mjs'))) {
    runStep('Generate EPG data from fixture', [
      'run',
      'fetch-epg',
      '--',
      '--input',
      fixturePath,
      '--output',
      path.join('.qa-public', 'data'),
    ]);
  }
  runStep('Static Astro build (isolated)', ['run', 'build'], {
    ASTRO_OUT_DIR: '.qa-dist',
    ASTRO_PUBLIC_DIR: '.qa-public',
  });

  const builtIndexPath = path.join(qaDistDir, 'index.html');
  if (!existsSync(builtIndexPath) || !existsSync(path.join(qaDistDir, 'favicon.svg'))) {
    throw new Error(
      '[QA FAILED] Missing expected build outputs (.qa-dist/index.html or .qa-dist/favicon.svg).',
    );
  }
  const builtHtml = readFileSync(builtIndexPath, 'utf8');
  for (const requiredId of [
    'programme-search',
    'channel-search',
    'day-tabs',
    'results-panel',
    'results-summary',
    'results-list',
    'schedule-updated',
  ]) {
    if (!builtHtml.includes(`id="${requiredId}"`)) {
      throw new Error(`[QA FAILED] Built index.html is missing required element #${requiredId}.`);
    }
  }

  console.log('\n[QA PASSED] All checks succeeded.');
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (existsSync(qaDistDir)) {
    rmSync(qaDistDir, { recursive: true, force: true });
  }
  if (existsSync(qaPublicDir)) {
    rmSync(qaPublicDir, { recursive: true, force: true });
  }
}
