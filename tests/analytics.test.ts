import { describe, expect, it } from 'vitest';
import { resolvePlausibleScriptUrl } from '../src/lib/analytics.ts';

describe('resolvePlausibleScriptUrl', () => {
  it('returns undefined when unset or blank', () => {
    expect(resolvePlausibleScriptUrl(undefined)).toBeUndefined();
    expect(resolvePlausibleScriptUrl('')).toBeUndefined();
    expect(resolvePlausibleScriptUrl('   ')).toBeUndefined();
  });

  it('trims and returns a valid https URL', () => {
    expect(
      resolvePlausibleScriptUrl('  https://plausible.pomeroy.me/js/pa-2Rnkd218NPMcMBC9BNs41.js  '),
    ).toBe('https://plausible.pomeroy.me/js/pa-2Rnkd218NPMcMBC9BNs41.js');
  });

  it('throws on malformed or non-HTTPS URLs', () => {
    expect(() => resolvePlausibleScriptUrl('not-a-url')).toThrow(/not a valid URL/);
    expect(() => resolvePlausibleScriptUrl('http://plausible.pomeroy.me/js/script.js')).toThrow(
      /must use https:\/\//,
    );
  });
});
