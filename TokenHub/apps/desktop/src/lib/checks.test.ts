import { describe, expect, it } from 'vitest';
import type { CheckResult } from './api';
import { failedChecks } from './checks';

const check = (name: string, status: CheckResult['status'], detail: string): CheckResult => ({
  name,
  status,
  detail,
  ms: 12,
});

describe('failedChecks', () => {
  it('says everything is fine when no check errored', () => {
    expect(failedChecks([])).toBe('Все проверки пройдены');
    expect(
      failedChecks([check('Прокси', 'ok', 'работает'), check('Релей', 'warn', 'медленно')]),
    ).toBe('Все проверки пройдены');
  });

  it('names only failing checks and joins details', () => {
    const text = failedChecks([
      check('Прокси', 'ok', 'работает'),
      check('Прокси', 'error', 'отказ соединения'),
      check('Ключ', 'error', 'неверный ключ'),
    ]);
    expect(text).toBe('Прокси: отказ соединения · Ключ: неверный ключ');
  });

  it('shortens long details to 90 characters', () => {
    const long = 'a'.repeat(100);
    expect(failedChecks([check('Тест', 'error', long)])).toBe(`Тест: ${'a'.repeat(90)}…`);
  });
});
