'use client';

import { invoke } from '@tauri-apps/api/core';

/* --------------------------------- helpers --------------------------------- */

/** True only inside the Tauri webview — the plain browser has no backend. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function readableError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return String(err ?? 'Неизвестная ошибка');
}

/** Every wrapper goes through here: no Tauri → a readable rejection, not a crash. */
async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error('Приложение запущено вне Tauri');
  }
  try {
    return await invoke<T>(name, args);
  } catch (err) {
    throw new Error(readableError(err));
  }
}

/** Strips any local address/port so a raw endpoint never reaches the UI. */
export function safeEndpoint(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return '—';
  if (/127\.0\.0\.1|localhost|0\.0\.0\.0/i.test(text)) return 'Защищённый маршрут';
  return text.replace(/:\d{2,5}(?=\/|$|\s)/g, '');
}

/** Settings store the accent as `#AARRGGBB`; the UI works with `#RRGGBB`. */
export function normalizeAccent(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (/^#[0-9a-fA-F]{8}$/.test(text)) return '#' + text.slice(3);
  return text;
}

/** Applies the stored accent to the `--accent` CSS variable. */
export function applyAccent(value: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const accent = normalizeAccent(value);
  if (!accent || accent === 'system') return;
  document.documentElement.style.setProperty('--accent', accent);
}

function pick<T>(raw: Record<string, unknown> | null | undefined, camel: string, pascal: string, fallback: T): T {
  if (!raw) return fallback;
  const value = raw[camel] ?? raw[pascal];
  return (value === undefined || value === null ? fallback : value) as T;
}

/* ---------------------------------- types ---------------------------------- */

export interface SettingsView {
  theme: string;
  accent: string;
  compactMode: boolean;
  autostart: boolean;
  startMinimized: boolean;
  usePool: boolean;
  autoFailover: boolean;
  cooldownMinutes: number;
  keyStrategy: string;
  keysSort: string;
  freeOnly: boolean;
  defaultModel: string;
  notifyEvents: boolean;
  notifyMessages: boolean;
  notifyUpdates: boolean;
  localPort: number;
  accessLabel: string;
  panelBlocked: boolean;
  proxyTokenSet: boolean;
  relayConfigured: boolean;
  accessKeySet: boolean;
  activeBaseUrl: string;
  upstream: string;
  updateChannel: string;
  firstRunDone: boolean;
  introSeen: boolean;
}

/** PascalCase keys, exactly as they live in settings.json. Secrets are refused by the backend. */
export interface SettingsUpdates {
  Theme?: string;
  Accent?: string;
  CompactMode?: boolean;
  Autostart?: boolean;
  StartMinimized?: boolean;
  UsePool?: boolean;
  AutoFailover?: boolean;
  CooldownMinutes?: number;
  KeyStrategy?: string;
  KeysSort?: string;
  FreeOnly?: boolean;
  DefaultModel?: string;
  NotifyEvents?: boolean;
  NotifyMessages?: boolean;
  NotifyUpdates?: boolean;
  LocalPort?: number;
  UpdateChannel?: string;
  FirstRunDone?: boolean;
  IntroSeen?: boolean;
}

export interface LegacyStatus {
  /** The old 1.13.x build is still on disk. */
  present: boolean;
  /** Its Windows service still exists — the one that holds port 8477. */
  service: boolean;
  path: string;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  configPath: string | null;
  memoryFile: string;
  opencodeRunning: boolean;
  accessLabel: string;
  accessKeySet: boolean;
  accessSince: string | null;
  planExpiresAt: string | null;
  proxyTokenSet: boolean;
}

export interface UsageDay {
  date: string;
  promptTokens: number;
  completionTokens: number;
  responses: number;
}

export interface UsageView {
  date: string;
  promptTokensToday: number;
  completionTokensToday: number;
  responsesToday: number;
  week: UsageDay[];
  totalPromptTokens: number;
  totalCompletionTokens: number;
  poolRequests: number;
  poolFailures: number;
  keys: number;
  enabledKeys: number;
  availableKeys: number;
}

export interface AppEvent {
  text: string;
  at: string;
}

export interface KeyStatus {
  id: string;
  label: string;
  masked: string;
  provider: string;
  order: number;
  primary: boolean;
  enabled: boolean;
  invalid: boolean;
  available: boolean;
  managed: boolean;
  blockedModels: string[];
  exhaustedUntilUtc: string | null;
  limitResetAtUtc: string | null;
  addedAtUtc: string | null;
  lastStatus: string;
  lastCheckUtc: string | null;
  requests: number;
  failures: number;
  avgMs: number;
  lastMs: number;
}

export interface ProxyStatus {
  running: boolean;
  port: number;
  preferredPort: number;
  portBusy: boolean;
  usePool: boolean;
  autoFailover: boolean;
  keyStrategy: string;
  cooldownMinutes: number;
  freeOnly: boolean;
  openCodeBaseUrl: string;
  activeKeyId: string | null;
  requests: number;
  failovers: number;
  promptTokens: number;
  completionTokens: number;
  promptTokensToday: number;
  completionTokensToday: number;
  usageResponsesToday: number;
  lastError: string;
  notices: string[];
  keys: KeyStatus[];
}

export interface CheckResult {
  name: string;
  status: 'ok' | 'warn' | 'error' | string;
  detail: string;
  ms: number;
}

export interface PanelMessage {
  id: string;
  title: string;
  body: string;
  severity: string;
  createdAt: string | null;
}

export interface PanelSkill {
  slug: string;
  title: string;
  description: string;
  body: string;
  version: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PlanInfo {
  expiresAt: string | null;
  createdAt: string | null;
  enabled: boolean;
}

export interface WeeklyInfo {
  available: boolean;
  keyCount: number;
  limitTokens: number;
  remainingTokens: number;
  usedPct: number;
  resetAt: string | null;
  exhausted: boolean;
}

export interface PanelSnapshot {
  label: string;
  plan: PlanInfo;
  weekly?: WeeklyInfo;
  bot: string;
  messages: PanelMessage[];
  skills: PanelSkill[];
  denied: boolean;
  keyUnknown: boolean;
  serverUnavailable: boolean;
  lastSyncUtc: string | null;
  accessKeySet: boolean;
  baseUrl: string;
}

export interface ActivateResult {
  ok: boolean;
  label: string;
  error: string | null;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  newer: boolean;
  tag: string;
  url: string;
  notes: string;
  publishedAt: string | null;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
  assetDigest: string | null;
  channel: string;
}

export interface UpdateProgress {
  stage: 'download' | 'verify' | 'installing' | 'error' | string;
  downloaded: number;
  total: number;
  percent: number;
  message: string;
}

export const checkUpdates = () => call<UpdateInfo>('check_updates');
export const installUpdate = () => call<string>('install_update');

export interface OpenCodeStatus {
  running: boolean;
  exePath: string | null;
  configPath: string | null;
  configExists: boolean;
  baseUrl: string;
  tokenSet: boolean;
}

export interface SkillEntry {
  id: string;
  name: string;
  title: string;
  description: string;
  installed: boolean;
  favorite: boolean;
  isNew: boolean;
  source: string;
}

export interface MemoryNote {
  id: string;
  at: string;
  kind: string;
  scope: string;
  text: string;
  tags: string[];
}

export interface MemoryStats {
  total: number;
  projects: number;
  today: number;
  sizeKb: number;
  tags: [string, number][];
}

/* -------------------------------- settings --------------------------------- */

export const getSettings = () => call<SettingsView>('get_settings');
export const getSettingsError = () => call<string | null>('get_settings_error');
export const updateSettings = (updates: SettingsUpdates) => call<SettingsView>('update_settings', { updates });
export const getAppInfo = () => call<AppInfo>('get_app_info');
export const resetStats = () => call<void>('reset_stats');

/// The old WPF install, if it is still around.
export const legacyStatus = () => call<LegacyStatus>('legacy_status');
export const removeLegacy = () => call<LegacyStatus>('remove_legacy');
export const getEvents = () => call<AppEvent[]>('get_events');

/* ---------------------------------- proxy ---------------------------------- */

export const getProxyStatus = () => call<ProxyStatus>('get_proxy_status');
export const startProxy = () => call<number>('start_proxy');
export const restartProxy = () => call<ProxyStatus>('restart_proxy');
export const stopProxy = () => call<ProxyStatus>('stop_proxy');
export const checkProxy = () => call<CheckResult[]>('check_proxy');
export const resetCooldowns = () => call<ProxyStatus>('reset_cooldowns');

export async function getUsage(): Promise<UsageView> {
  const raw = await call<Record<string, unknown>>('get_usage');
  const weekRaw = (raw.week ?? []) as Record<string, unknown>[];
  return {
    date: String(raw.date ?? ''),
    promptTokensToday: Number(raw.promptTokensToday ?? 0),
    completionTokensToday: Number(raw.completionTokensToday ?? 0),
    responsesToday: Number(raw.responsesToday ?? 0),
    week: weekRaw.map((day) => ({
      date: String(pick(day, 'date', 'Date', '')),
      promptTokens: Number(pick(day, 'promptTokens', 'PromptTokens', 0)),
      completionTokens: Number(pick(day, 'completionTokens', 'CompletionTokens', 0)),
      responses: Number(pick(day, 'responses', 'Responses', 0)),
    })),
    totalPromptTokens: Number(raw.totalPromptTokens ?? 0),
    totalCompletionTokens: Number(raw.totalCompletionTokens ?? 0),
    poolRequests: Number(raw.poolRequests ?? 0),
    poolFailures: Number(raw.poolFailures ?? 0),
    keys: Number(raw.keys ?? 0),
    enabledKeys: Number(raw.enabledKeys ?? 0),
    availableKeys: Number(raw.availableKeys ?? 0),
  };
}

/* ----------------------------------- keys ---------------------------------- */

export const listKeys = () => call<KeyStatus[]>('list_keys');

/** Provider is optional — the backend derives it from the key prefix. */
export const addKey = (label: string, key: string, provider?: string | null) =>
  call<string>('add_key', { label, key, provider: provider ?? null });

/** label and key are optional; omit whichever should stay untouched. */
export const updateKey = (args: { id: string; label?: string; key?: string }) =>
  call<void>('update_key', {
    id: args.id,
    label: args.label ?? null,
    key: args.key ?? null,
  });

export const removeKey = (id: string) => call<void>('remove_key', { id });
export const toggleKey = (id: string) => call<boolean>('toggle_key', { id });
export const reorderKeys = (ids: string[]) => call<void>('reorder_keys', { ids });
export const checkKey = (id: string) => call<string>('check_key', { id });
/** Minimal generation request: proves the key works and checks its quota (spends 1 token). */
export const checkKeyQuota = (id: string) => call<string>('check_key_quota', { id });
export const checkAllKeys = () => call<CheckResult[]>('check_all_keys');
export const setFailover = (enabled: boolean) => call<void>('set_failover', { enabled });
export const setKeyStrategy = (strategy: string) => call<void>('set_key_strategy', { strategy });

/* ---------------------------------- panel ---------------------------------- */

export const getPanel = () => call<PanelSnapshot>('get_panel');
export const panelActivate = (accessKey: string) => call<ActivateResult>('panel_activate', { accessKey });
export const panelSync = () => call<PanelSnapshot>('panel_sync');
export const panelHeartbeat = () => call<void>('panel_heartbeat');
export const panelForget = () => call<void>('panel_forget');

/* --------------------------------- opencode -------------------------------- */

export const getOpenCodeStatus = () => call<OpenCodeStatus>('get_opencode_status');
export const applyOpenCodeConfig = () => call<string>('apply_opencode_config');
export const openOpenCode = () => call<void>('open_opencode');
export const restartOpenCode = () => call<void>('restart_opencode');
export const openPath = (path: string) => call<void>('open_path', { path });
export const revealPath = (path: string) => call<void>('reveal_path', { path });
/** Writes a key bundle into Documents and returns its path. */
export const exportKeys = () => call<string>('export_keys');
/** Adds the keys from a bundle file; returns how many were added. */
export const importKeys = (path: string) => call<number>('import_keys', { path });
/** Writes a readable diagnostics report into Documents and returns its path. */
export const exportDiagnostics = () => call<string>('export_diagnostics');
/** Runs the full scan and returns a short diagnostics text for one support message. */
export const collectDiagnostics = () => call<string>('collect_diagnostics');
export const openTerminal = (path: string) => call<void>('open_terminal', { path });
export const openUrl = (url: string) => call<void>('open_url', { url });
export const openConfigFile = () => call<void>('open_config_file');

/* ---------------------------------- skills --------------------------------- */

export const listSkills = () => call<SkillEntry[]>('list_skills');
export const installSkill = (id: string) => call<string>('install_skill', { id });
export const importSkillFolder = (path: string) => call<number>('import_skill_folder', { path });
export const toggleFavoriteSkill = (id: string, on: boolean) => call<void>('toggle_favorite_skill', { id, on });
export const openSkillsFolder = () => call<void>('open_skills_folder');

/* ---------------------------------- memory --------------------------------- */

export interface MemoryQuery {
  query?: string;
  scope?: string;
  kind?: string;
  limit?: number;
}

function normalizeNote(raw: Record<string, unknown>): MemoryNote {
  return {
    id: String(pick(raw, 'id', 'Id', '')),
    at: String(pick(raw, 'at', 'At', '')),
    kind: String(pick(raw, 'kind', 'Kind', 'note')),
    scope: String(pick(raw, 'scope', 'Scope', '')),
    text: String(pick(raw, 'text', 'Text', '')),
    tags: (pick<string[]>(raw, 'tags', 'Tags', []) ?? []).map(String),
  };
}

export async function listMemory(args: MemoryQuery = {}): Promise<MemoryNote[]> {
  const raw = await call<Record<string, unknown>[]>('list_memory', {
    query: args.query ?? null,
    scope: args.scope ?? null,
    kind: args.kind ?? null,
    limit: args.limit ?? null,
  });
  return (raw ?? []).map(normalizeNote);
}

export async function saveMemory(args: {
  text: string;
  kind?: string;
  tags?: string[];
  scope?: string;
}): Promise<MemoryNote> {
  const raw = await call<Record<string, unknown>>('save_memory', {
    text: args.text,
    kind: args.kind ?? null,
    tags: args.tags ?? [],
    scope: args.scope ?? null,
  });
  return normalizeNote(raw);
}

export const deleteMemory = (id: string) => call<void>('delete_memory', { id });
export const clearMemory = () => call<void>('clear_memory');
export const memoryStats = () => call<MemoryStats>('memory_stats');
export const openMemoryFile = () => call<void>('open_memory_file');
