'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { CloudMark } from '@/components/ui/cloud-mark';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toaster';
import {
  addKey,
  applyOpenCodeConfig,
  getOpenCodeStatus,
  openOpenCode,
  openUrl,
  startProxy,
  updateSettings,
  type OpenCodeStatus,
} from '@/lib/api';
import { refreshAll, useKeys, usePanel, useProxyStatus, useSettings } from '@/lib/hooks';
import { useFocusTrap } from '@/lib/focus-trap';

const OPENCODE_DOWNLOAD_URL = 'https://opencode.ai/desktop';

const STEPS = [
  { id: 0, title: 'Знакомство', icon: Sparkles },
  { id: 1, title: 'OpenCode', icon: Download },
  { id: 2, title: 'Ключи', icon: KeyRound },
  { id: 3, title: 'Пул', icon: Wifi },
  { id: 4, title: 'Проверка', icon: ShieldCheck },
];

interface OnboardingProps {
  onDone: () => void;
  /** Reopened from «Как работает»: just a tour, nothing to save. */
  replay?: boolean;
}

/** First-run setup: short steps, each with one clear action and a live result. */
export function Onboarding({ onDone, replay = false }: OnboardingProps) {
  const { addToast } = useToast();
  const keysState = useKeys();
  const proxyState = useProxyStatus();
  const settingsState = useSettings();
  const panelState = usePanel();

  const [step, setStep] = useState(0);
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [usePool, setUsePool] = useState<boolean | null>(() => null);
  const [opencode, setOpencode] = useState<OpenCodeStatus | null>(null);
  const [configPath, setConfigPath] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const keys = keysState.data ?? [];
  const proxy = proxyState.data;
  const poolEnabled = usePool ?? proxy?.usePool ?? settingsState.data?.usePool ?? false;
  const bot = panelState.data?.bot?.trim();
  const installed = !!opencode?.exePath;
  const missing = opencode !== null && !opencode.exePath;

  useEffect(() => {
    if (!proxy) return;
    if (usePool === null) setUsePool(proxy.usePool);
  }, [proxy, usePool]);

  useEffect(() => {
    let alive = true;
    getOpenCodeStatus()
      .then((status) => alive && setOpencode(status))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Re-check when the user reaches the OpenCode step or the final check.
  useEffect(() => {
    if (step !== 1 && step !== 4) return;
    let alive = true;
    getOpenCodeStatus()
      .then((status) => alive && setOpencode(status))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [step]);

  const finish = async () => {
    if (replay) {
      onDone();
      return;
    }
    setBusy('finish');
    try {
      await updateSettings({ FirstRunDone: true, IntroSeen: true });
      refreshAll();
      onDone();
    } catch (err) {
      addToast({ title: 'Не удалось завершить настройку', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    if (replay) {
      onDone();
      return;
    }
    setBusy('skip');
    try {
      await updateSettings({ FirstRunDone: true, IntroSeen: true });
      refreshAll();
      onDone();
    } catch {
      onDone();
    } finally {
      setBusy(null);
    }
  };

  const handleAddKey = async () => {
    if (busy) return;
    if (!key.trim()) {
      addToast({ title: 'Вставьте ключ доступа', type: 'warning' });
      return;
    }
    setBusy('key');
    try {
      await addKey(label.trim() || 'Ключ', key.trim());
      setLabel('');
      setKey('');
      keysState.reload();
      addToast({ title: 'Ключ добавлен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось добавить ключ', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handlePoolToggle = async (value: boolean) => {
    setUsePool(value);
    try {
      await updateSettings({ UsePool: value });
      if (value) await startProxy();
      proxyState.reload();
      settingsState.reload();
    } catch (err) {
      setUsePool(!value);
      addToast({ title: 'Не удалось переключить пул', description: (err as Error).message, type: 'error' });
    }
  };

  const handleStartPool = async () => {
    setBusy('pool');
    try {
      await updateSettings({ UsePool: true });
      setUsePool(true);
      await startProxy();
      proxyState.reload();
      addToast({ title: 'Локальный пул запущен', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось запустить пул', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleApply = async () => {
    setBusy('apply');
    try {
      const path = await applyOpenCodeConfig();
      setConfigPath(path);
      addToast({ title: 'Настройки OpenCode записаны', type: 'success' });
      const status = await getOpenCodeStatus();
      setOpencode(status);
    } catch (err) {
      addToast({ title: 'Не удалось записать конфиг', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleRecheck = async () => {
    setBusy('recheck');
    try {
      const status = await getOpenCodeStatus();
      setOpencode(status);
      addToast({
        title: status.exePath ? 'OpenCode найден' : 'OpenCode пока не найден',
        type: status.exePath ? 'success' : 'warning',
      });
    } catch (err) {
      addToast({ title: 'Не удалось проверить OpenCode', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleOpen = async () => {
    setBusy('open');
    try {
      await openOpenCode();
      addToast({ title: 'OpenCode запущен', type: 'success' });
      const status = await getOpenCodeStatus();
      setOpencode(status);
    } catch (err) {
      addToast({ title: 'Не удалось открыть OpenCode', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const openDownload = () => {
    openUrl(OPENCODE_DOWNLOAD_URL).catch((err) =>
      addToast({ title: 'Не удалось открыть сайт', description: (err as Error).message, type: 'error' })
    );
  };

  useFocusTrap(dialogRef, true, () => {
    if (busy === null) void skip();
  });

  const available = keys.filter((item) => item.available).length;
  const lastStep = STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-[var(--bg)] p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={replay ? 'Как работает TokenHub' : 'Первый запуск TokenHub'}
    >
      <div className="pointer-events-none absolute inset-0 opacity-70" aria-hidden>
        <div className="absolute left-1/2 top-0 h-72 w-[min(720px,90vw)] -translate-x-1/2 rounded-full bg-[var(--accent)] opacity-[0.07] blur-3xl" />
      </div>

      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
        className="relative flex max-h-full w-full max-w-2xl flex-col overflow-hidden plate rounded-2xl p-5 sm:p-7"
      >
        <div className="flex shrink-0 items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CloudMark className="h-8 w-auto" />
            <div>
              <p className="text-[15px] font-semibold">TokenHub</p>
              <p className="text-xs text-[var(--muted)]">
                {replay ? 'Как это работает' : 'Первый запуск'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={skip}
            disabled={busy !== null}
            className="rounded-lg p-2 text-[var(--muted)] transition-colors hover:bg-[var(--card-hover)] hover:text-[var(--text)] disabled:opacity-50"
            aria-label={replay ? 'Закрыть' : 'Пропустить настройку'}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Step rail */}
        <ol className="mt-5 grid shrink-0 grid-cols-5 gap-2 sm:mt-6" aria-label="Шаги настройки">
          {STEPS.map((item) => {
            const done = step > item.id;
            const active = step === item.id;
            return (
              <li key={item.id} className="min-w-0">
                <div
                  className={
                    'h-1 rounded-full transition-colors duration-300 ' +
                    (done ? 'bg-[var(--ok)]' : active ? 'bg-[var(--accent)]' : 'bg-[var(--border)]')
                  }
                />
                <p
                  className={
                    'mt-2 truncate text-[11px] ' +
                    (active ? 'text-[var(--text)]' : 'text-[var(--muted)]')
                  }
                >
                  {item.title}
                </p>
              </li>
            );
          })}
        </ol>

        <div className="mt-5 min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-1">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              className="min-h-[240px]"
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            >
              {step === 0 && (
                <div>
                  <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Добро пожаловать в TokenHub</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    TokenHub — это пульт для ваших ключей: он принимает запросы от OpenCode, выбирает
                    рабочий ключ и передаёт запрос дальше. Поэтому рядом нужен{' '}
                    <span className="font-medium text-[var(--text)]">OpenCode</span> — приложение, в
                    котором вы работаете с ассистентом.
                  </p>
                  <ul className="mt-3 space-y-1.5 text-[13px]">
                    {[
                      ['Один пул вместо одного ключа', 'При лимите TokenHub сам возьмёт следующий — диалог не прервётся.'],
                      ['OpenCode настраивается сам', 'TokenHub запишет opencode.json; в нём служебный ключ, а не ваши.'],
                      ['Скиллы под рукой', 'Готовые наборы инструкций для OpenCode — в разделе «Скиллы».'],
                    ].map(([title, text], index) => (
                      <li key={title} className="flex gap-2.5">
                        <span className="mono mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] text-[10px] text-[var(--text-2)]">
                          {index + 1}
                        </span>
                        <span>
                          <span className="font-medium">{title}</span>
                          <span className="block text-[12px] text-[var(--muted)]">{text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-[13px] font-medium">
                          <Download className="size-4 text-[var(--accent)]" strokeWidth={1.5} />
                          Сначала установите OpenCode
                        </p>
                        <p className="mt-1 text-[12px] leading-relaxed text-[var(--muted)]">
                          Без OpenCode TokenHub работать не сможет — именно он отправляет запросы к
                          моделям. Если его ещё нет на компьютере, скачайте и установите.
                        </p>
                        {opencode && (
                          <p
                            className={
                              'mt-1.5 flex items-center gap-1.5 text-[12px] ' +
                              (installed ? 'text-[var(--ok)]' : 'text-[var(--warn)]')
                            }
                          >
                            <span
                              className={'led size-1.5 rounded-full ' + (installed ? 'bg-[var(--ok)]' : 'bg-[var(--warn)]')}
                              aria-hidden
                            />
                            {installed
                              ? 'OpenCode уже установлен на этом компьютере'
                              : 'OpenCode пока не найден — установите его до последнего шага'}
                          </p>
                        )}
                      </div>
                      <Button variant="outline" size="sm" onClick={openDownload} className="shrink-0">
                        <Download className="mr-2 size-4" strokeWidth={1.5} />
                        Скачать OpenCode
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {step === 1 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Установите OpenCode</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    OpenCode — это приложение, в котором вы общаетесь с ассистентом. TokenHub не заменяет
                    его, а подключает к нему пул ключей: без OpenCode запросы отправлять некуда.
                  </p>
                  <ol className="mt-4 space-y-2 text-[13px] text-[var(--text-2)]">
                    {[
                      'Скачайте OpenCode с opencode.ai/desktop и установите его.',
                      'Вернитесь сюда и нажмите «Проверить снова».',
                      'На последнем шаге TokenHub сам пропишет конфиг и запустит OpenCode.',
                    ].map((text, index) => (
                      <li key={text} className="flex gap-3">
                        <span className="mono mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-2)]">
                          {index + 1}
                        </span>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>

                  <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                    <div>
                      <p className="text-xs text-[var(--muted)]">OpenCode на этом компьютере</p>
                      <p className="mt-1 flex items-center gap-2 text-[13px] font-medium">
                        <span
                          className={
                            'led size-1.5 rounded-full ' +
                            (opencode === null
                              ? 'bg-[var(--muted)]'
                              : installed
                                ? opencode.running
                                  ? 'bg-[var(--ok)]'
                                  : 'bg-[var(--accent)]'
                                : 'bg-[var(--danger)]')
                          }
                          aria-hidden
                        />
                        {opencode === null
                          ? 'Проверяем…'
                          : installed
                            ? opencode.running
                              ? 'Найден и запущен'
                              : 'Найден, пока не запущен'
                            : 'Не найден'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      <Button variant="outline" onClick={handleRecheck} loading={busy === 'recheck'} disabled={busy !== null}>
                        <RefreshCw className="mr-2 size-4" strokeWidth={1.5} />
                        Проверить снова
                      </Button>
                      <Button variant={missing ? 'default' : 'outline'} onClick={openDownload}>
                        <Download className="mr-2 size-4" strokeWidth={1.5} />
                        Скачать OpenCode
                      </Button>
                    </div>
                  </div>

                  {missing && (
                    <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
                      Можно продолжить настройку и установить OpenCode позже — тогда просто вернитесь
                      сюда или в раздел «Запуск OpenCode».
                    </p>
                  )}
                  {installed && (
                    <p className="mt-3 flex items-center gap-2 text-[13px] text-[var(--ok)]">
                      <CheckCircle2 className="size-4" strokeWidth={1.5} />
                      OpenCode установлен — можно переходить к ключам
                    </p>
                  )}
                </div>
              )}

              {step === 2 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Ключи провайдера</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Ключи — это доступы к моделям. Ключ выдаёт администратор. Один ключ быстро
                    упирается в лимит, поэтому TokenHub хранит несколько и переключает их сам.
                  </p>
                  <p className="mt-2 text-[12px] leading-relaxed text-[var(--muted)]">
                    Если панель уже передала ключи, они появятся здесь автоматически — можно сразу
                    нажать «Далее». Дополнительные ключи можно добавить вручную: метка нужна только
                    чтобы различать их в пуле. Ключи хранятся только на этом компьютере в
                    зашифрованном виде.
                  </p>
                  <p className="mt-3 text-[13px] text-[var(--text-2)]">
                    Уже добавлено: <span className="font-medium text-[var(--text)]">{keys.length}</span>
                    {keys.length > 0 && (
                      <span className="text-[var(--muted)]"> · доступны: {available}</span>
                    )}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Input
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder="Название (необязательно)"
                      className="max-w-48"
                      aria-label="Название ключа"
                    />
                    <Input
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      onKeyDown={(event) => event.key === 'Enter' && handleAddKey()}
                      placeholder="Ключ доступа"
                      className="min-w-48 flex-1"
                      aria-label="Ключ доступа"
                    />
                    <Button onClick={handleAddKey} loading={busy === 'key'} disabled={busy !== null}>
                      Добавить
                    </Button>
                  </div>
                  {keys.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {keys.slice(0, 6).map((item) => (
                        <span
                          key={item.id}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-2)]"
                        >
                          <span
                            className={
                              'led size-1.5 rounded-full ' +
                              (item.available ? 'bg-[var(--ok)]' : item.enabled ? 'bg-[var(--warn)]' : 'bg-[var(--muted)]')
                            }
                            aria-hidden
                          />
                          {item.label}
                          <span className="mono text-[var(--muted)]">{item.masked}</span>
                        </span>
                      ))}
                      {keys.length > 6 && (
                        <span className="text-[11px] text-[var(--muted)]">и ещё {keys.length - 6}</span>
                      )}
                    </div>
                  )}
                  {keys.length === 0 && (
                    <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">
                      Без ключа пул не сможет работать. Добавьте хотя бы один ключ или закройте
                      настройку и добавьте его позже в разделе «Резервные ключи».
                    </p>
                  )}
                </div>
              )}

              {step === 3 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Локальный пул</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Когда пул включён, OpenCode отправляет запросы в TokenHub, а TokenHub выбирает
                    рабочий ключ. Если ключ упёрся в лимит или не отвечает, запрос незаметно уходит на
                    следующий — диалог не прерывается.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-2)]">
                    {['OpenCode', 'TokenHub', 'Ваши ключи'].map((item, index) => (
                      <span key={item} className="flex items-center gap-2">
                        <span className="rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-medium">
                          {item}
                        </span>
                        {index < 2 && <ArrowRight className="size-3.5 text-[var(--muted)]" strokeWidth={1.5} />}
                      </span>
                    ))}
                  </div>
                  <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                    <div>
                      <p className="text-[13px] font-medium">Использовать локальный пул</p>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">
                        {proxy?.running ? 'Прокси запущен и слушает этот компьютер' : 'Прокси ещё не запущен'}
                      </p>
                    </div>
                    <Switch checked={poolEnabled} onCheckedChange={handlePoolToggle} aria-label="Использовать локальный пул" />
                  </div>
                  {!proxy?.running && (
                    <Button className="mt-4" variant="outline" onClick={handleStartPool} loading={busy === 'pool'}>
                      <Play className="mr-2 size-4" strokeWidth={1.5} />
                      Запустить пул сейчас
                    </Button>
                  )}
                  {proxy?.running && (
                    <p className="mt-4 flex items-center gap-2 text-[13px] text-[var(--ok)]">
                      <CheckCircle2 className="size-4" strokeWidth={1.5} />
                      Пул работает — можно переходить дальше
                    </p>
                  )}
                </div>
              )}

              {step === 4 && (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Проверка OpenCode</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-2)]">
                    Остался последний шаг: TokenHub пропишет адрес пула в{' '}
                    <span className="mono text-[var(--text-2)]">opencode.json</span> и поможет запустить
                    OpenCode. Старый конфиг он сохранит в резервной копии, а ваши остальные настройки не
                    тронет.
                  </p>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                      <p className="text-xs text-[var(--muted)]">Конфигурация</p>
                      <p className="mt-1 text-[13px] font-medium">
                        {configPath
                          ? 'opencode.json записан'
                          : opencode?.configExists
                            ? 'opencode.json найден'
                            : 'Файл ещё не записан'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                      <p className="text-xs text-[var(--muted)]">OpenCode</p>
                      <p className="mt-1 flex items-center gap-2 text-[13px] font-medium">
                        <span
                          className={
                            'led size-1.5 rounded-full ' +
                            (opencode === null
                              ? 'bg-[var(--muted)]'
                              : !installed
                                ? 'bg-[var(--danger)]'
                                : opencode.running
                                  ? 'bg-[var(--ok)]'
                                  : 'bg-[var(--warn)]')
                          }
                          aria-hidden
                        />
                        {opencode === null
                          ? 'Проверяем…'
                          : !installed
                            ? 'Не найден'
                            : opencode.running
                              ? 'Запущен'
                              : 'Установлен, не запущен'}
                      </p>
                    </div>
                  </div>
                  {missing && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--danger-bd)] bg-[var(--danger-bg)] p-3">
                      <p className="text-[12px] leading-relaxed text-[var(--danger)]">
                        OpenCode не найден — без него TokenHub не сможет отправлять запросы. Установите
                        его и нажмите «Проверить снова».
                      </p>
                      <div className="flex shrink-0 gap-2">
                        <Button variant="outline" size="sm" onClick={handleRecheck} loading={busy === 'recheck'}>
                          Проверить снова
                        </Button>
                        <Button size="sm" onClick={openDownload}>
                          <Download className="mr-1.5 size-4" strokeWidth={1.5} />
                          Скачать
                        </Button>
                      </div>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button onClick={handleApply} loading={busy === 'apply'} disabled={busy !== null}>
                      Записать конфиг OpenCode
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleOpen}
                      loading={busy === 'open'}
                      disabled={!installed || busy !== null}
                    >
                      <Play className="mr-2 size-4" strokeWidth={1.5} />
                      Открыть OpenCode
                    </Button>
                    {bot && (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          openUrl(bot.startsWith('http') ? bot : `https://t.me/${bot.replace(/^@/, '')}`).catch(
                            () => undefined
                          )
                        }
                      >
                        <ExternalLink className="mr-2 size-4" strokeWidth={1.5} />
                        Открыть бота
                      </Button>
                    )}
                  </div>
                  {!missing && opencode?.configExists && !configPath && (
                    <p className="mt-3 text-xs text-[var(--muted)]">
                      Нажмите «Записать конфиг OpenCode», чтобы добавить в него провайдера TokenHub.
                    </p>
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="mt-5 flex shrink-0 items-center justify-between gap-3 border-t border-[var(--hairline)] pt-4">
          <button
            type="button"
            onClick={skip}
            disabled={busy !== null}
            className="text-xs text-[var(--muted)] transition-colors hover:text-[var(--text)] disabled:opacity-50"
          >
            {replay ? 'Закрыть' : 'Пропустить и перейти в приложение'}
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="ghost" onClick={() => setStep((value) => value - 1)} disabled={busy !== null}>
                Назад
              </Button>
            )}
            {step < lastStep ? (
              <Button onClick={() => setStep((value) => value + 1)} disabled={!replay && step === 2 && keys.length === 0}>
                Далее
                <ArrowRight className="ml-2 size-4" strokeWidth={1.5} />
              </Button>
            ) : (
              <Button onClick={finish} loading={busy === 'finish'}>
                Готово
              </Button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
