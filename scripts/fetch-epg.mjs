import { runFetchEpg } from '../src/lib/epg-fetcher.ts';

runFetchEpg(process.argv.slice(2)).catch((error) => {
  console.error('[fetch-epg] Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
