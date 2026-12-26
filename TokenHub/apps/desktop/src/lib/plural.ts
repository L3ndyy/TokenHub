/**
 * Russian plural forms: plural(3, ['скилл', 'скилла', 'скиллов']) → «3 скилла».
 * One helper for the whole app, because hand-written suffixes read like a machine.
 */
export function plural(count: number, forms: [string, string, string]): string {
  const value = Math.abs(Math.trunc(count)) % 100;
  const last = value % 10;
  if (value > 10 && value < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

/** «3 скилла», «1 ключ», «12 дней» — the number and its form together. */
export function pluralize(count: number, forms: [string, string, string]): string {
  return `${count} ${plural(count, forms)}`;
}

/** Days left until a timestamp: «через 6 дней», «сегодня», «завтра». */
export function daysLeft(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const ms = date.getTime() - Date.now();
  if (ms <= 0) return null;
  const days = Math.ceil(ms / 86_400_000);
  if (days <= 1) return 'сегодня';
  return `через ${pluralize(days, ['день', 'дня', 'дней'])}`;
}

/** Short date: «20 декабря». */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(date);
}