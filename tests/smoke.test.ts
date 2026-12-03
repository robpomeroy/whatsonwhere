import { describe, expect, it } from 'vitest';

describe('project setup', () => {
  it('runs Vitest in happy-dom environment', () => {
    expect(typeof window).toBe('object');
  });
});
