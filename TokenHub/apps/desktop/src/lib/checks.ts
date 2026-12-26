import type { CheckResult } from './api';

const shorten = (text: string, limit = 90) =>
  text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;

/// Names the failing checks so a toast never says "2 ошибки" without saying which ones.
export function failedChecks(results: CheckResult[]): string {
  const failed = results.filter((check) => check.status === 'error');
  if (failed.length === 0) return 'Все проверки пройдены';
  return failed.map((check) => `${check.name}: ${shorten(check.detail)}`).join(' · ');
}
