import { describe, expect, it } from 'vitest';
import {
  formatDayLabel,
  formatDuration,
  formatTime12h,
  formatUpdatedAt,
  getUkDateKey,
  parseXmltvTimestamp,
} from '../src/lib/dates.ts';

describe('parseXmltvTimestamp', () => {
  it('parses UTC (+0000), BST (+0100), negative offsets, and missing offsets', () => {
    expect(parseXmltvTimestamp('20261203073500 +0000')).toBe('2026-12-03T07:35:00.000Z');
    expect(parseXmltvTimestamp('20260715233000 +0100')).toBe('2026-07-15T22:30:00.000Z');
    expect(parseXmltvTimestamp('20261203073500 -0500')).toBe('2026-12-03T12:35:00.000Z');
    expect(parseXmltvTimestamp('20261203073500')).toBe('2026-12-03T07:35:00.000Z');
  });

  it('throws on invalid format, out-of-range fields, invalid offsets, or non-existent dates', () => {
    expect(() => parseXmltvTimestamp('not-a-date')).toThrow();
    expect(() => parseXmltvTimestamp('20261303073500 +0000')).toThrow();
    expect(() => parseXmltvTimestamp('20260230073500 +0000')).toThrow();
    expect(() => parseXmltvTimestamp('20261203253500 +0000')).toThrow();
    expect(() => parseXmltvTimestamp('20261203073500 +9900')).toThrow();
  });
});

describe('getUkDateKey', () => {
  it('returns YYYY-MM-DD in Europe/London during GMT and BST, and empty string on invalid input', () => {
    expect(getUkDateKey('2026-12-03T07:35:00.000Z')).toBe('2026-12-03');
    expect(getUkDateKey('2026-07-15T23:30:00.000Z')).toBe('2026-07-16');
    expect(getUkDateKey(new Date('2026-12-03T07:35:00.000Z'))).toBe('2026-12-03');
    expect(getUkDateKey('invalid-date')).toBe('');
  });
});

describe('formatTime12h', () => {
  it('formats morning, midday, midnight, and evening times in 12-hour am/pm', () => {
    expect(formatTime12h('2026-12-03T07:35:00.000Z')).toBe('7:35 am');
    expect(formatTime12h('2026-12-03T12:00:00.000Z')).toBe('12:00 pm');
    expect(formatTime12h('2026-12-03T00:15:00.000Z')).toBe('12:15 am');
    expect(formatTime12h('2026-12-03T18:05:00.000Z')).toBe('6:05 pm');
    expect(formatTime12h('invalid-date')).toBe('');
  });

  it('applies BST offset in summer', () => {
    expect(formatTime12h('2026-07-15T22:30:00.000Z')).toBe('11:30 pm');
  });
});

describe('formatDuration', () => {
  it('formats minutes, hours, and invalid dates cleanly', () => {
    expect(formatDuration('2026-12-03T07:35:00.000Z', '2026-12-03T07:45:00.000Z')).toBe('10 min');
    expect(formatDuration('2026-12-03T07:00:00.000Z', '2026-12-03T08:00:00.000Z')).toBe('1 hr');
    expect(formatDuration('2026-12-03T07:00:00.000Z', '2026-12-03T08:15:00.000Z')).toBe(
      '1 hr 15 min',
    );
    expect(formatDuration('invalid', '2026-12-03T08:00:00.000Z')).toBe('');
  });
});

describe('formatDayLabel', () => {
  it('labels Yesterday, Today, Tomorrow, standard dates, and handles invalid keys safely', () => {
    const todayKey = '2026-12-03';
    expect(formatDayLabel('2026-12-02', todayKey)).toBe('Yesterday (Wed 2 Dec)');
    expect(formatDayLabel('2026-12-03', todayKey)).toBe('Today (Thu 3 Dec)');
    expect(formatDayLabel('2026-12-04', todayKey)).toBe('Tomorrow (Fri 4 Dec)');
    expect(formatDayLabel('2026-12-05', todayKey)).toBe('Sat 5 Dec');
    expect(formatDayLabel('not-a-date', todayKey)).toBe('not-a-date');
    expect(formatDayLabel('2026-12-05', 'bad-today')).toBe('Sat 5 Dec');
  });
});

describe('formatUpdatedAt', () => {
  it('formats ISO timestamp in UK date and 12-hour am/pm time and guards invalid input', () => {
    const formatted = formatUpdatedAt('2026-12-03T09:05:00.000Z');
    expect(formatted).toContain('3 Dec 2026');
    expect(formatted).toContain('9:05 am');
    expect(formatUpdatedAt('not-a-date')).toBe('');
  });
});
