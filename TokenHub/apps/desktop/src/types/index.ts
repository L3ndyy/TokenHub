export interface PoolKey {
  id: string;
  label: string;
  masked: string;
  order: number;
  primary: boolean;
  enabled: boolean;
  invalid: boolean;
  available: boolean;
  blockedModels: string[];
  exhaustedUntilUtc: string | null;
  lastStatus: string;
  requests: number;
  failures: number;
  avgMs: number;
  lastMs: number;
}

export interface PoolStatus {
  running: boolean;
  port: number;
  usePool: boolean;
  autoFailover: boolean;
  keyStrategy: 'ordered' | 'roundRobin' | 'leastUsed';
  cooldownMinutes: number;
  openCodeBaseUrl: string;
  activeKeyId: string;
  requests: number;
  failovers: number;
  promptTokens: number;
  completionTokens: number;
  promptTokensToday: number;
  completionTokensToday: number;
  usageResponsesToday: number;
  lastError: string;
  keys: PoolKey[];
}

export interface AccessKey {
  id: string;
  label: string;
  key: string;
  createdAt: string;
  active: boolean;
}

export interface AppSettings {
  version: string;
  theme: 'light' | 'dark' | 'system';
  accent: string;
  compactMode: boolean;
  autostart: boolean;
  startMinimized: boolean;
  autoFailover: boolean;
  keyStrategy: 'ordered' | 'roundRobin' | 'leastUsed';
  cooldownMinutes: number;
  freeOnly: boolean;
  defaultModel: string;
  notifyEvents: boolean;
  notifyMessages: boolean;
  notifyUpdates: boolean;
  usePool: boolean;
  localPort: number;
  proxyBase: string;
  proxySecret: string;
  accessKey: string;
  accessLabel: string;
  keys: ApiKeyEntry[];
}

export interface ApiKeyEntry {
  id: string;
  key: string;
  label: string;
  managed: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface PanelSnapshot {
  version: string;
  states: Record<string, KeyState>;
  handed: HandedKey[];
  plan: PlanInfo;
  proxy: ProxyInfo;
}

export interface KeyState {
  keyId: string;
  status: 'active' | 'exhausted' | 'error' | 'paused';
  requestsToday: number;
  failuresToday: number;
  lastUsed: string | null;
}

export interface HandedKey {
  id: string;
  poolKeyId: string;
  accessKeyId: string;
  createdAt: string;
  requestsToday: number;
  failuresToday: number;
}

export interface PlanInfo {
  tier: string;
  tokensLimit: number;
  tokensUsed: number;
  daysRemaining: number;
}

export interface ProxyInfo {
  baseUrl: string;
  upstream: string;
  nvidia: string;
  panel: string;
}

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode | React.ComponentType<{ className?: string }>;
  badge?: number;
  badgeLabel?: string;
}

export interface Toast {
  id: string;
  title: string;
  description?: string;
  type?: 'success' | 'error' | 'warning' | 'info';
  duration?: number;
  action?: React.ReactNode;
}