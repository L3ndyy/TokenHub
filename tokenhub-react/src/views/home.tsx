'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Play, Zap, Activity, Clock } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toaster';
import {
  applyOpenCodeConfig,
  checkAllKeys,
  checkProxy,
  getEvents,
  getUsage,
  isTauri,
  legacyStatus,
  openOpenCode,
  removeLegacy,
  startProxy,
  stopProxy,
  type LegacyStatus,
  type UsageDay,
} from '@/lib/api';
import { useAppInfo, useLoader, useProxyStatus } from '@/lib/hooks';
import { plural, daysLeft, shortDate } from '@/lib/plural';
import { failedChecks } from '@/lib/checks';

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

export function HomeView(_props: { onNavigate?: (id: string) => void }) {
  const { addToast } = useToast();
  const proxyState = useProxyStatus();
  const info = useAppInfo();
  const usageState = useLoader({ key: 'usage', loader: getUsage, ttl: 5000 });
  const [legacy, setLegacy] = useState<LegacyStatus | null>(null);
  const [cleaning, setCleaning] = useState(false);

  // The 1.13.x build may still be installed; check once per mount, quietly.
  useEffect(() => {
    if (!isTauri()) return;
    legacyStatus()
      .then(setLegacy)
      .catch(() => setLegacy(null));
  }, []);

  const proxy = proxyState.data;
  const usage = usageState.data;
  const app = info.data;

  const error = proxyState.error || usageState.error || info.error;
  const loading = proxyState.loading || usageState.loading || info.loading;

  const reloadAll = () => {
    proxyState.reload();
    usageState.reload();
    info.reload();
  };

  const running = proxy?.running ?? false;
  const totalKeys = usage?.keys ?? proxy?.keys.length ?? 0;
  const availableKeys = usage?.availableKeys ?? proxy?.keys.filter((k) => k.available).length ?? 0;
  const enabledKeys = usage?.enabledKeys ?? proxy?.keys.filter((k) => k.enabled).length ?? 0;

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
  const previousWeekTokens = history
    .slice(-14, -7)
    .reduce((sum, day) => sum + tokensOf(day), 0);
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

  const METRICS = [
    { label: `${plural(weekResponses, ['запрос', 'запроса', 'запросов'])} за неделю`, value: weekResponses, decimals: 0, suffix: '' },
    { label: `${plural(weekTokens, ['токен', 'токена', 'токенов'])} за неделю`, value: weekTokens / 1_000_000, decimals: 1, suffix: ' млн' },
    { label: `${plural(poolFailures, ['сбой', 'сбоя', 'сбоев'])} ключей`, value: poolFailures, decimals: 0, suffix: '' },
  ];

  // What the pool is doing right now — read straight from get_proxy_status, never invented.
  const proxyKeys = proxy?.keys ?? [];
  const activeKey = proxyKeys.find((key) => key.id === proxy?.activeKeyId) ?? null;
  const exhaustedKeys = proxyKeys
    .filter((key) => !!key.exhaustedUntilUtc && new Date(key.exhaustedUntilUtc).getTime() > Date.now())
    .sort((a, b) => new Date(a.exhaustedUntilUtc as string).getTime() - new Date(b.exhaustedUntilUtc as string).getTime());
  const earliestExhausted = exhaustedKeys[0]?.exhaustedUntilUtc ?? null;
  const poolStatus = (() => {
    if (activeKey) return `активный ключ: ${activeKey.label}`;
    if (proxyKeys.length > 0 && exhaustedKeys.length === proxyKeys.length) {
      const date = shortDate(earliestExhausted);
      const left = daysLeft(earliestExhausted);
      return `все ключи в лимите${date ? ` до ${date}` : ''}${left ? ` · ${left}` : ''}`;
    }
    if (exhaustedKeys.length > 0) {
      const date = shortDate(earliestExhausted);
      const left = daysLeft(earliestExhausted);
      return `ближайшее восстановление:${date ? ` ${date}` : ''}${left ? ` · ${left}` : ''}`;
    }
    return null;
  })();

  const handleOpenOpenCode = async () => {
    try {
      await openOpenCode();
      addToast({ title: 'OpenCode запущен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось открыть OpenCode', description: (err as Error).message, type: 'error' });
    }
  };

  const handleSetup = async () => {
    try {
      await applyOpenCodeConfig();
      const results = await checkAllKeys();
      const ok = results.filter((r) => r.status === 'ok').length;
      addToast({ title: 'Настройка завершена', description: `Работают ${ok} из ${results.length} ключей`, type: 'success' });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Настройка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleCheckAll = async () => {
    try {
      const results = await checkProxy();
      const failed = results.filter((r) => r.status === 'error').length;
      addToast({
        title: failed ? 'Есть проблемы' : 'Всё в порядке',
        description: failed ? failedChecks(results) : 'Все проверки пройдены',
        type: failed ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Проверка не удалась', description: (err as Error).message, type: 'error' });
    }
  };

  const handleEvents = async () => {
    try {
      const events = await getEvents();
      if (events.length === 0) {
        addToast({ title: 'Журнал событий пуст', type: 'info' });
        return;
      }
      events.slice(0, 3).forEach((event) => addToast({ title: event.text, type: 'info' }));
    } catch (err) {
      addToast({ title: 'Не удалось получить события', description: (err as Error).message, type: 'error' });
    }
  };

  const handleRemoveLegacy = async () => {
    setCleaning(true);
    try {
      const heldPort = legacy?.service ?? false;
      const next = await removeLegacy();
      setLegacy(next);
      const left = next.present || next.service;
      // The old service owns 8477, so the proxy had to sit on another port; give it back and
      // rewrite the route, otherwise OpenCode keeps the port that is gone.
      if (!left && heldPort) {
        await stopProxy().catch(() => undefined);
        await startProxy().catch(() => undefined);
        await applyOpenCodeConfig().catch(() => undefined);
      }
      addToast({
        title: left ? 'Старая версия удалена не полностью' : 'Старая версия удалена',
        description: left
          ? 'Часть файлов занята: закройте TokenHub 1.13.8 и нажмите ещё раз'
          : 'Ключи, настройки и память остались на месте',
        type: left ? 'warning' : 'success',
      });
      reloadAll();
    } catch (err) {
      addToast({ title: 'Не удалось убрать старую версию', description: (err as Error).message, type: 'error' });
    } finally {
      setCleaning(false);
    }
  };

  const QUICK_ACTIONS = [
    { id: 'setup', label: 'Настроить всё', icon: Zap, description: 'Применит конфиг и проверит ключи', action: handleSetup },
    { id: 'check', label: 'Проверить всё', icon: Activity, description: 'Полная диагностика системы', action: handleCheckAll },
    { id: 'journal', label: 'Журнал событий', icon: Clock, description: 'История всех операций', action: handleEvents },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-semibold engrave">Главная</h1>
        <p className="text-[13px] text-[var(--muted)]">Состояние сервисов и запуск OpenCode</p>
      </div>

      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reloadAll}>
              Повторить
            </Button>
          </div>
        </Card>
      )}

      {/* Hero status card */}
      <Card>
        <div className="flex items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2">
              <motion.span
                animate={running ? { opacity: [1, 0.5, 1] } : { opacity: 1 }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                className={cn('led size-2 rounded-full', running ? 'bg-[var(--ok)]' : 'bg-[var(--danger)]')}
                aria-hidden
              />
              <h2 className="text-base font-medium">{loading ? 'Проверяю…' : running ? 'Всё работает' : 'Остановлено'}</h2>
            </div>
            <p className="text-[13px] text-[var(--text-2)]">
              {loading
                ? 'Загрузка…'
                : `OpenCode ${app?.opencodeRunning ? 'запущен' : 'остановлен'}, подключение ${running ? 'активно' : 'не активно'}, ${availableKeys} из ${totalKeys} ключей доступно`}
            </p>
            {legacy?.service && (
              <p className="mt-1 text-xs text-[var(--danger)]">
                Порт 8477 держит служба старой версии — OpenCode пока ходит в неё, а не в эту сборку.
              </p>
            )}
            {!loading && poolStatus && (
              <p className="mt-1 text-xs text-[var(--muted)]">{poolStatus}</p>
            )}
          </div>
          <Button variant="default" onClick={handleOpenOpenCode} className="shrink-0">
            <Play className="mr-2 size-4" strokeWidth={1.5} />
            Открыть OpenCode
          </Button>
        </div>
      </Card>

      {/* The 1.13.x WPF build, if it is still installed */}
      {legacy && (legacy.present || legacy.service) && (
        <Card>
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <h3 className="text-[13px] font-medium">Осталась старая версия 1.13.8</h3>
              <p className="mt-1 text-[13px] text-[var(--text-2)]">
                {legacy.service
                  ? 'Её служба держит порт 8477 — OpenCode ходит в неё, а не в эту сборку.'
                  : 'Она больше не нужна: файлы и ярлыки можно убрать.'}{' '}
                Ключи, настройки и память останутся на месте.
              </p>
              <Tooltip label={legacy.path} side="top">
                <p className="mono mt-1 max-w-full truncate text-xs text-[var(--muted)]">
                  {legacy.path}
                </p>
              </Tooltip>
            </div>
            <Button
              variant="outline"
              className="shrink-0"
              loading={cleaning}
              disabled={cleaning}
              onClick={handleRemoveLegacy}
            >
              Убрать старую версию
            </Button>
          </div>
        </Card>
      )}

      {/* Quick Actions */}
      <Card>
        <h3 className="engrave mb-4 text-[13px] font-medium text-[var(--text-2)]">Быстрые действия</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={action.action}
              className={cn(
                'flex flex-col items-start gap-2 rounded-lg p-4 text-left',
                'border border-[var(--hairline)] bg-[var(--card)]',
                'transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)] active:translate-y-px'
              )}
            >
              <action.icon className="size-[18px] text-[var(--text-2)]" strokeWidth={1.5} />
              <span className="font-medium">{action.label}</span>
              <p className="text-[13px] text-[var(--muted)]">{action.description}</p>
            </button>
          ))}
        </div>
      </Card>

      {/* Statistics */}
      <Card>
        <h3 className="engrave mb-5 text-[12px] font-medium text-[var(--muted)]">Статистика</h3>
        {loading && !usage && !proxy && <RowsSkeleton rows={3} />}
        {!(loading && !usage && !proxy) && (<>
        {/* Hero: money saved this week, with the week-over-week delta. */}
        <div>
          <p className="mono text-[34px] font-medium leading-none tabular-nums">
            <CountUp value={savedRub} decimals={0} />
            <span className="text-[var(--text-2)]"> ₽</span>
          </p>
          <p className="mt-2 text-[12px] text-[var(--muted)]">
            сэкономлено за неделю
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
    </div>
  );
}
