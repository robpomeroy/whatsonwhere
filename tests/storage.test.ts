import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadSavedChannels,
  loadSavedProgramme,
  saveChannels,
  saveProgramme,
} from '../src/lib/storage.ts';

describe('storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('saves and loads the last selected programme title', () => {
    expect(loadSavedProgramme()).toBeNull();
    saveProgramme('Peter Rabbit');
    expect(loadSavedProgramme()).toBe('Peter Rabbit');
    saveProgramme(null);
    expect(loadSavedProgramme()).toBeNull();
  });

  it('saves and loads selected channel IDs', () => {
    expect(loadSavedChannels()).toEqual([]);
    saveChannels(['cbeebies.uk', 'cbbc.uk']);
    expect(loadSavedChannels()).toEqual(['cbeebies.uk', 'cbbc.uk']);
    saveChannels([]);
    expect(loadSavedChannels()).toEqual([]);
  });

  it('handles corrupt JSON in localStorage gracefully', () => {
    window.localStorage.setItem('whatsonwhere:channels', '{not-valid-json');
    expect(loadSavedChannels()).toEqual([]);

    window.localStorage.setItem('whatsonwhere:channels', '"not-an-array"');
    expect(loadSavedChannels()).toEqual([]);
  });

  it('handles storage errors gracefully without throwing', () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;

    expect(loadSavedProgramme(brokenStorage)).toBeNull();
    expect(loadSavedChannels(brokenStorage)).toEqual([]);
    expect(() => saveProgramme('Bluey', brokenStorage)).not.toThrow();
    expect(() => saveChannels(['cbeebies.uk'], brokenStorage)).not.toThrow();
  });
});
