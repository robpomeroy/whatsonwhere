import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

function runStep(label, args) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(npmCmd, args, {
    stdio: 'inherit',
    shell: isWindows,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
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
if (existsSync(fixturePath) && existsSync(path.resolve('scripts/fetch-epg.mjs'))) {
  runStep('Generate EPG data from fixture', ['run', 'fetch-epg', '--', '--input', fixturePath]);
}

runStep('Static Astro build', ['run', 'build']);

console.log('\n[QA PASSED] All checks succeeded.');
