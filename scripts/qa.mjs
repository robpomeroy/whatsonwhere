import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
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
    console.error(`\n[QA FAILED] ${label}`);
    process.exit(result.status ?? 1);
  }
}

runStep('Type check (astro check & tsc)', ['run', 'typecheck']);
runStep('JavaScript / TypeScript / Astro lint', ['run', 'lint:js']);
runStep('CSS lint', ['run', 'lint:css']);
runStep('Formatting check', ['run', 'format:check']);
runStep('Tests & coverage', ['run', 'test:coverage']);

const fixturePath = path.resolve('tests/fixtures/sample-epg.xml');
const dataDir = path.resolve('public/data');
const backupDataDir = path.resolve(`public/.data-qa-bak-${process.pid}`);
const qaDistDir = path.resolve('.qa-dist');

let hadLiveData = false;
if (existsSync(dataDir)) {
  renameSync(dataDir, backupDataDir);
  hadLiveData = true;
}

try {
  if (existsSync(fixturePath) && existsSync(path.resolve('scripts/fetch-epg.mjs'))) {
    runStep('Generate EPG data from fixture', ['run', 'fetch-epg', '--', '--input', fixturePath]);
  }
  runStep('Static Astro build (isolated)', ['run', 'build'], { ASTRO_OUT_DIR: '.qa-dist' });
} finally {
  if (existsSync(qaDistDir)) {
    rmSync(qaDistDir, { recursive: true, force: true });
  }
  if (existsSync(dataDir)) {
    rmSync(dataDir, { recursive: true, force: true });
  }
  if (hadLiveData && existsSync(backupDataDir)) {
    renameSync(backupDataDir, dataDir);
  }
}

console.log('\n[QA PASSED] All checks succeeded.');
