import { describe, expect, it } from 'vitest';
import { daysLeft, plural, pluralize, shortDate } from './plural';

describe('plural', () => {
  const forms: [string, string, string] = ['скилл', 'скилла', 'скиллов'];

  it('picks the form for Russian numbers', () => {
    expect(plural(1, forms)).toBe('скилл');
    expect(plural(2, forms)).toBe('скилла');
    expect(plural(3, forms)).toBe('скилла');
    expect(plural(4, forms)).toBe('скилла');
    expect(plural(5, forms)).toBe('скиллов');
    expect(plural(11, forms)).toBe('скиллов');
    expect(plural(12, forms)).toBe('скиллов');
    expect(plural(14, forms)).toBe('скиллов');
    expect(plural(21, forms)).toBe('скилл');
    expect(plural(22, forms)).toBe('скилла');
    expect(plural(25, forms)).toBe('скиллов');
    expect(plural(101, forms)).toBe('скилл');
    expect(plural(111, forms)).toBe('скиллов');
  });

  it('handles zero, negative and fractional counts', () => {
    expect(plural(0, forms)).toBe('скиллов');
    expect(plural(-1, forms)).toBe('скилл');
    expect(plural(-2, forms)).toBe('скилла');
    expect(plural(2.9, forms)).toBe('скилла');
  });

  it('joins number and form', () => {
    expect(pluralize(3, forms)).toBe('3 скилла');
    expect(pluralize(1, ['ключ', 'ключа', 'ключей'])).toBe('1 ключ');
  });
});

describe('daysLeft', () => {
  const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

  it('returns null for empty, invalid and past dates', () => {
    expect(daysLeft(null)).toBeNull();
    expect(daysLeft(undefined)).toBeNull();
    expect(daysLeft('not-a-date')).toBeNull();
    expect(daysLeft(iso(-60_000))).toBeNull();
  });

  it('formats today, tomorrow and future days', () => {
    expect(daysLeft(iso(10 * 60_000))).toBe('сегодня');
    expect(daysLeft(iso(2 * 86_400_000))).toBe('через 2 дня');
    expect(daysLeft(iso(5 * 86_400_000))).toBe('через 5 дней');
    expect(daysLeft(iso(21 * 86_400_000))).toBe('через 21 день');
  });
});

describe('shortDate', () => {
  it('formats Russian month names and tolerates bad input', () => {
    expect(shortDate('2026-12-20T12:00:00Z')).toBe('20 декабря');
    expect(shortDate(null)).toBeNull();
    expect(shortDate('bad')).toBeNull();
  });
});
