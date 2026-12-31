'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Calendar, Key, Shield, LogOut } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { openPath, panelForget, getUsage, type UsageDay } from '@/lib/api';
import { refreshAll, useAppInfo, useLoader, usePanel } from '@/lib/hooks';
import { plural, daysLeft, shortDate } from '@/lib/plural';
import { useConfirm } from '@/components/ui/confirm-dialog';

const DAY_MS = 86_400_000;

/** Reference price for the «Экономия» estimate only: $0.55 per 1M tokens at 95 ₽ per dollar. */
const REFERENCE_USD_PER_MILLION = 0.55;
const RUB_PER_USD = 95;

/** Tallest bar or line point as a fraction of the plot height, leaving room for the value label. */
const CHART_PEAK = 0.8;
/** Internal drawing units of the trend-line SVG; the element is stretched to the plot box. */
const CHART_WIDTH = 700;
const CHART_HEIGHT = 100;

/** One number format everywhere: space-separated thousands, at most one decimal. */
function formatMillions(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value);
}

function shortDay(date: string): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return date;
  const label = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' }).format(parsed).replace('.', '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Change against the previous week: «+45 % к прошлой неделе», with a real minus sign. */
function formatWeekDelta(percent: number): string {
  const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
  return `${sign}${Math.abs(percent)} % к прошлой неделе`;
}

/** Counts a stat number up to its value once, in 600 ms, ease-out, no bounce. */
function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const format = useMemo(
    () => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: decimals }),
    [decimals]
  );

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const from = fromRef.current;
    if (reduced || from === value) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const duration = 600;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3); // ease-out
      const next = from + (value - from) * eased;
      fromRef.current = next;
      setDisplay(next);
      if (t < 1) frame = requestAnimationFrame(tick);
      else fromRef.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <>{format.format(display)}</>;
}

function dateLabel(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function ProfileView() {
  const { addToast } = useToast();
  const { confirm: panelForgetConfirm, dialog: confirmDialog } = useConfirm();
  const panelState = usePanel();
  const info = useAppInfo();
  const usageState = useLoader({ key: 'usage', loader: getUsage, ttl: 5000 });

  const panel = panelState.data;
  const app = info.data;

  const label = panel?.label?.trim() || 'Не подключено';
  const since = panel?.plan.createdAt ?? app?.accessSince ?? null;
  const expires = panel?.plan.expiresAt ?? app?.planExpiresAt ?? null;

  const createdMs = since ? new Date(since).getTime() : null;
  const expiresMs = expires ? new Date(expires).getTime() : null;
  const totalDays = createdMs && expiresMs ? Math.max(1, Math.round((expiresMs - createdMs) / DAY_MS)) : null;
  const elapsedDays = createdMs && expiresMs
    ? Math.min(totalDays ?? 0, Math.max(0, Math.round((Date.now() - createdMs) / DAY_MS)))
    : null;
  const leftDays = expiresMs ? Math.ceil((expiresMs - Date.now()) / DAY_MS) : null;

  const sinceText = dateLabel(since);
  const active = !!(app?.accessKeySet || panel?.accessKeySet);
  // «Бессрочно» is only true once a key is actually active; before that the date is unknown.
  const expiryValue = expires ? shortDate(expires) ?? '—' : active ? 'бессрочно' : '—';
  const remainingText = leftDays === null ? null : leftDays > 0 ? daysLeft(expires) : 'срок истёк';
  // Accent on «Продлить» only when access actually runs out within a week.
  const expiringSoon = leftDays !== null && leftDays <= 7;
  // The «План» cell shows the real date, never the bare word «активен».
  const planUntil = panel?.plan.enabled && expires ? shortDate(expires) ?? '—' : '—';

  const error = panelState.error || info.error || usageState.error;
  const reloadAll = () => {
    // Every screen reads the same panel data: refresh all of them, not just this one, or the
    // header keeps showing «Не подключено» after a successful activation.
    refreshAll();
  };

  const openBot = async () => {
    const bot = (panel?.bot ?? '').trim();
    if (!bot) {
      addToast({ title: 'Контакт панели не указан', type: 'warning' });
      return;
    }
    try {
      if (/^https?:\/\//i.test(bot)) {
        await openPath(bot);
        return;
      }
      if (bot.startsWith('@') || /^t\.me\//i.test(bot)) {
        const url = bot.startsWith('@') ? `https://t.me/${bot.slice(1)}` : `https://${bot}`;
        await openPath(url);
        return;
      }
      await navigator.clipboard.writeText(bot);
      addToast({ title: 'Контакт скопирован', description: bot, type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось открыть контакт', description: (err as Error).message, type: 'error' });
    }
  };

  const handleForget = async () => {
    const ok = await panelForgetConfirm({
      title: 'Выйти?',
      description: 'Ключ доступа будет удалён с этого компьютера.',
      confirmLabel: 'Выйти',
      cancelLabel: 'Отмена',
    });
    if (!ok) return;
    try {
      await panelForget();
      addToast({ title: 'Вы вышли', type: 'success' });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Не удалось выйти', description: (err as Error).message, type: 'error' });
    }
  };

  /* ------------------------------- statistics ------------------------------- */

  const usage = usageState.data;
  const week = usage?.week ?? [];
  // Every stored day, oldest first. `history` is added by the backend; read it defensively so
  // the dashboard still renders (minus the week-over-week delta) if it is not forwarded yet.
  const history = (usage as unknown as { history?: UsageDay[] } | null)?.history ?? [];

  const tokensOf = (day: { promptTokens: number; completionTokens: number }) =>
    day.promptTokens + day.completionTokens;

  const weekTokens = week.reduce((sum, day) => sum + tokensOf(day), 0);
  const weekResponses = week.reduce((sum, day) => sum + day.responses, 0);

  // Honest estimate: this week's real tokens, priced at the reference rate above.
  const savedRub = (weekTokens / 1_000_000) * REFERENCE_USD_PER_MILLION * RUB_PER_USD;
  const economyHint = `оценка по ${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(REFERENCE_USD_PER_MILLION)} $ за 1 млн токенов`;

  // This week against the seven days before it. Both weeks must exist, and a zero previous
  // week would make the percentage meaningless, so the delta is omitted in those cases.
  const previousWeekTokens = history.slice(-14, -7).reduce((sum, day) => sum + tokensOf(day), 0);
  const weekDelta =
    history.length >= 14 && previousWeekTokens > 0
      ? Math.round(((weekTokens - previousWeekTokens) / previousWeekTokens) * 100)
      : null;

  const chart = week.map((day) => ({
    date: day.date,
    label: shortDay(day.date),
    tokens: tokensOf(day),
  }));
  // One shared scale for the line and the bars, capped below the full height so the value
  // label above the tallest point always fits.
  const scale = Math.max(1, ...chart.map((day) => day.tokens));
  const shareOfMax = (tokens: number) => (tokens / scale) * CHART_PEAK * 100; // % of plot height
  const linePoints = chart
    .map((day, i) => `${((i + 0.5) / chart.length) * CHART_WIDTH},${CHART_HEIGHT - shareOfMax(day.tokens)}`)
    .join(' ');
  const lastDay = chart[chart.length - 1];
  const lastLeft = chart.length ? ((chart.length - 0.5) / chart.length) * 100 : 0;
  const maxDayTokens = chart.reduce((max, day) => Math.max(max, day.tokens), 0);

  const poolFailures = usage?.poolFailures ?? 0;

  const weekly = panel?.weekly;
  const weeklyLeftPct = weekly?.available ? Math.max(0, 100 - (weekly.usedPct ?? 0)) : 0;
  const weeklyReset = weekly?.resetAt ? dateLabel(weekly.resetAt) : null;
  const weeklyMillion = (value: number) =>
    new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value / 1_000_000);

  const METRICS = [
    { label: `${plural(weekResponses, ['запрос', 'запроса', 'запросов'])} за неделю`, value: weekResponses, decimals: 0, suffix: '' },
    { label: `${plural(weekTokens, ['токен', 'токена', 'токенов'])} за неделю`, value: weekTokens / 1_000_000, decimals: 1, suffix: ' млн' },
    { label: `${plural(poolFailures, ['сбой', 'сбоя', 'сбоев'])} ключей`, value: poolFailures, decimals: 0, suffix: '' },
  ];

  return (
    <div className="space-y-6">
      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Profile Hero */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="truncate text-[22px] font-semibold">{label}</h2>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]',
                  active
                    ? 'border-[var(--ok-bd)] bg-[var(--ok-bg)] text-[var(--ok)]'
                    : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--muted)]'
                )}
              >
                <span className={cn('led size-1.5 rounded-full', active ? 'bg-[var(--ok)]' : 'bg-[var(--muted)]')} aria-hidden />
                {active ? 'активен' : 'не активен'}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-[var(--muted)]">
              {sinceText ? `с ${sinceText}` : 'дата активации неизвестна'}
            </p>
          </div>
          <Button
            variant="outline"
            onClick={handleForget}
            disabled={!active}
            className="shrink-0 hover:border-[var(--danger-bd)] hover:text-[var(--danger)]"
          >
            <LogOut className="mr-2 size-4" strokeWidth={1.5} />
            Выйти
          </Button>
        </div>

        <div className="mt-6 rounded-lg border border-[var(--hairline)] bg-[var(--bg-subtle)] p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Срок доступа</p>
              <p className="mono mt-1 text-[15px] tabular-nums text-[var(--text)]">{expiryValue}</p>
              {remainingText && <p className="mt-1 text-xs text-[var(--muted)]">{remainingText}</p>}
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">План</p>
              <p className="mono mt-1 text-[15px] tabular-nums text-[var(--text)]">{active ? planUntil : '—'}</p>
            </div>
          </div>
          {totalDays !== null && (
            <div className="mt-4">
              <Progress value={elapsedDays ?? 0} max={totalDays} />
            </div>
          )}
          {!active && (
            <p className="mt-4 text-[13px] text-[var(--muted)]">Панель не подключена — данные появятся после активации</p>
          )}
        </div>

        {active && weekly?.available && (
          <div className="mt-4 rounded-lg border border-[var(--hairline)] bg-[var(--bg-subtle)] p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">
                Недельный лимит{weekly.keyCount > 1 ? ` · ключей: ${weekly.keyCount}` : ''}
              </p>
              <p className="mono text-[12px] tabular-nums text-[var(--muted)]">
                осталось {weeklyLeftPct}%
              </p>
            </div>
            <p className="mono mt-2 text-[15px] tabular-nums text-[var(--text)]">
              ≈ {weeklyMillion(weekly.remainingTokens)} из {weeklyMillion(weekly.limitTokens)} млн токенов
            </p>
            <div className="mt-2">
              <Progress value={weeklyLeftPct} max={100} />
            </div>
            <p className="mt-2 text-xs text-[var(--muted)]">
              {weekly.exhausted
                ? 'Лимит исчерпан'
                : weeklyReset
                  ? `Обновление ключа и лимита: ${weeklyReset}`
                  : 'Обновление ключа раз в неделю'}
            </p>
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant={expiringSoon ? 'default' : 'outline'} onClick={openBot}>
            <Calendar className="mr-2 size-4" strokeWidth={1.5} />
            Продлить
          </Button>
          <Button variant="outline" onClick={openBot}>
            <Key className="mr-2 size-4" strokeWidth={1.5} />
            Сменить ключ
          </Button>
          <Button variant="outline" onClick={openBot}>
            <Shield className="mr-2 size-4" strokeWidth={1.5} />
            Поддержка
          </Button>
        </div>
      </Card>

      {/* Statistics (moved from Home) */}
      <Card>
        <h3 className="engrave mb-5 text-[12px] font-medium text-[var(--muted)]">Статистика</h3>
        {usageState.loading && !usage && <RowsSkeleton rows={3} />}
        {!(usageState.loading && !usage) && (<>
        {/* Hero: money saved this week, with the week-over-week delta. */}
        <div>
          <p className="mono text-[34px] font-medium leading-none tabular-nums">
            <CountUp value={savedRub} decimals={0} />
            <span className="text-[var(--text-2)]"> ₽</span>
          </p>
          <p className="mt-2 text-[12px] text-[var(--muted)]">
            сэкономлено за неделю · ориентировочно
            {weekDelta !== null && (
              <span
                className={cn(
                  'mono ml-3 tabular-nums',
                  weekDelta > 0
                    ? 'text-[var(--ok)]'
                    : weekDelta < 0
                      ? 'text-[var(--danger)]'
                      : 'text-[var(--muted)]'
                )}
              >
                {formatWeekDelta(weekDelta)}
              </span>
            )}
          </p>
          <p className="mt-1 text-[11px] text-[var(--muted)]">{economyHint}</p>
        </div>

        {/* Secondary metrics */}
        <div className="mt-5 grid grid-cols-3 gap-4 border-t border-[var(--hairline)] pt-5">
          {METRICS.map((metric) => (
            <div key={metric.label}>
              <p className="mono text-[19px] font-medium leading-none tabular-nums">
                <CountUp value={metric.value} decimals={metric.decimals} />
                {metric.suffix}
              </p>
              <p className="mt-1.5 text-[11px] text-[var(--muted)]">{metric.label}</p>
            </div>
          ))}
        </div>

        {/* Daily dynamics */}
        <div className="mt-5 border-t border-[var(--hairline)] pt-5">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <span className="text-[12px] text-[var(--muted)]">Динамика за 7 дней</span>
            <span className="mono text-[11px] text-[var(--muted)] tabular-nums">
              макс. {formatMillions(maxDayTokens / 1_000_000)} млн в день
            </span>
          </div>

          <div className="well rounded-lg px-4 py-3">
            {chart.length > 0 ? (
              <div>
                <div className="relative h-[120px]">
                  {/* Thin neutral gridlines, behind everything. */}
                  {[40, 60, 80].map((top) => (
                    <span
                      key={top}
                      className="gridline absolute inset-x-0 h-px"
                      style={{ top: `${top}%` }}
                      aria-hidden
                    />
                  ))}

                  {/* Seven bars, one per day. Height is proportional; no animation on refresh. */}
                  <div className="absolute inset-0 flex items-end">
                    {chart.map((day, i) => (
                      <div key={day.date} className="flex h-full flex-1 items-end justify-center">
                        <div
                          className={cn(
                            'w-[64%] rounded-t-[4px] transition-opacity duration-[120ms] ease-out hover:opacity-90',
                            i === chart.length - 1 ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                          )}
                          style={{ height: `${shareOfMax(day.tokens)}%` }}
                        />
                      </div>
                    ))}
                  </div>

                  {/* The accent trend line, drawn over the bars. */}
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
                    preserveAspectRatio="none"
                    aria-hidden
                  >
                    <polyline
                      points={linePoints}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  {/* Last point: accent dot, a short leader down to the bar, and its real value. */}
                  {lastDay && (
                    <>
                      <span
                        className="absolute size-[7px] -translate-x-1/2 translate-y-1/2 rounded-full bg-[var(--accent)]"
                        style={{ left: `${lastLeft}%`, bottom: `${shareOfMax(lastDay.tokens)}%` }}
                        aria-hidden
                      />
                      <span
                        className="absolute w-px -translate-x-1/2 bg-[var(--accent)]"
                        style={{
                          left: `${lastLeft}%`,
                          bottom: `${shareOfMax(lastDay.tokens)}%`,
                          height: 7,
                        }}
                        aria-hidden
                      />
                      <span
                        className="mono absolute translate-x-[-95%] whitespace-nowrap text-[11px] leading-none text-[var(--accent)] tabular-nums"
                        style={{
                          left: `${lastLeft}%`,
                          bottom: `calc(${shareOfMax(lastDay.tokens)}% + 7px)`,
                        }}
                      >
                        {formatMillions(lastDay.tokens / 1_000_000)} млн
                      </span>
                    </>
                  )}
                </div>

                {/* Baseline: a hairline under the bars instead of an invisible dashed line. */}
                <div className="mt-2 h-px bg-[var(--hairline)]" aria-hidden />

                <div className="mt-1.5 flex">
                  {chart.map((day) => (
                    <span
                      key={day.date}
                      className="mono flex-1 text-center text-[11px] text-[var(--muted)]"
                    >
                      {day.label}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex h-[120px] items-center justify-center">
                <p className="text-[13px] text-[var(--muted)]">Пока нет данных о токенах</p>
              </div>
            )}
          </div>
        </div>
        </>)}
      </Card>
      {confirmDialog}
    </div>
  );
}
