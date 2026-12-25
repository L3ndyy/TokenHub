export interface WhatsNewItem {
  title: string;
  description: string;
}

export interface WhatsNewRelease {
  version: string;
  title: string;
  items: WhatsNewItem[];
}

/** Notes for releases that should show the «Что нового» overlay after an update. */
export const WHATS_NEW_RELEASES: WhatsNewRelease[] = [
  {
    version: '1.15.24',
    title: 'Честная проверка ключей и лимитов',
    items: [
      {
        title: 'Проверка лимитов',
        description:
          'Кнопка «Проверить лимиты» делает минимальный запрос к модели и честно показывает: ключ работает, лимит исчерпан или ключ недействителен.',
      },
      {
        title: 'Когда ключ снова заработает',
        description:
          'У исчерпанных ключей видно, когда снимется пауза, а проблемные ключи собраны в отдельном списке с причиной.',
      },
      {
        title: 'Больше ложных «всё работает»',
        description:
          'Проверка списка моделей больше не снимает паузу с исчерпанного ключа — только реальная генерация.',
      },
      {
        title: 'Быстрее и без лишних трат',
        description:
          'Ключи проверяются параллельно, с прогрессом и кэшем на несколько минут.',
      },
    ],
  },
];

const SEEN_KEY = 'whatsNewSeenVersion';
const DISABLED_KEY = 'whatsNewDisabled';

function parseVersion(value: string): number[] {
  return value
    .replace(/^v/i, '')
    .split('.')
    .map((part) => parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function latestWhatsNewVersion(): string | null {
  if (WHATS_NEW_RELEASES.length === 0) return null;
  return [...WHATS_NEW_RELEASES].sort((a, b) => compareVersions(b.version, a.version))[0].version;
}

/** The newest release note that is not newer than the app and is newer than what the user saw. */
export function whatsNewFor(current: string, seen: string | null): WhatsNewRelease | null {
  if (!seen) return null;
  const applicable = WHATS_NEW_RELEASES
    .filter((release) => compareVersions(release.version, current) <= 0)
    .filter((release) => compareVersions(release.version, seen) > 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  return applicable[0] ?? null;
}

export function whatsNewDecision(current: string, returningUser: boolean): WhatsNewRelease | null {
  if (typeof window === 'undefined') return null;
  const seen = localStorage.getItem(SEEN_KEY);
  if (!seen) {
    if (!returningUser) {
      // Fresh install: onboarding already explains the app, so remember the version silently.
      localStorage.setItem(SEEN_KEY, current);
      return null;
    }
    // Existing install from a version that did not track «what's new»: treat as an update.
    if (localStorage.getItem(DISABLED_KEY) === '1') {
      localStorage.setItem(SEEN_KEY, current);
      return null;
    }
    const release = whatsNewFor(current, '0.0.0');
    if (!release) localStorage.setItem(SEEN_KEY, current);
    return release;
  }
  if (localStorage.getItem(DISABLED_KEY) === '1') {
    if (compareVersions(seen, current) < 0) localStorage.setItem(SEEN_KEY, current);
    return null;
  }
  const release = whatsNewFor(current, seen);
  if (!release && compareVersions(seen, current) < 0) {
    localStorage.setItem(SEEN_KEY, current);
  }
  return release;
}

export function markWhatsNewSeen(version: string, dontShowAgain: boolean): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(SEEN_KEY, version);
  if (dontShowAgain) localStorage.setItem(DISABLED_KEY, '1');
}
