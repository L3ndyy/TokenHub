/**
 * Tiny in-memory response cache with TTL, in-flight deduplication and LRU eviction.
 * Kept separate from hooks.ts so it can be tested without React.
 */

export interface CacheEntry {
  data: unknown;
  at: number;
  error: string | null;
  promise?: Promise<unknown>;
}

interface CacheOptions {
  /** Maximum number of entries kept across all keys. */
  limit?: number;
  /** Prefix → maximum number of entries for that group (memory search queries pile up). */
  groupLimits?: Record<string, number>;
  now?: () => number;
}

function message(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Неизвестная ошибка');
}

export class ResponseCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly limit: number;
  private readonly groupLimits: Record<string, number>;
  private readonly now: () => number;

  constructor(options: CacheOptions = {}) {
    this.limit = options.limit ?? 100;
    this.groupLimits = options.groupLimits ?? {};
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  /** Latest known value, even when stale; null when nothing was loaded yet. */
  peek<T>(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry || entry.data === null) return null;
    this.touch(key, entry);
    return entry.data as T;
  }

  /** Fresh cached value within TTL, or null when missing/stale/in-flight. */
  fresh<T>(key: string, ttl: number): T | null {
    const entry = this.entries.get(key);
    if (!entry || entry.data === null || entry.promise) return null;
    if (this.now() - entry.at >= ttl) return null;
    this.touch(key, entry);
    return entry.data as T;
  }

  load<T>(key: string, loader: () => Promise<T>, ttl: number): Promise<T> {
    const entry = this.entries.get(key);
    // ttl <= 0 means a forced reload: never join a possibly stale in-flight request.
    if (ttl > 0 && entry?.promise) return entry.promise as Promise<T>;
    if (ttl > 0 && this.fresh<T>(key, ttl) !== null) {
      return Promise.resolve(entry!.data as T);
    }
    const promise = loader()
      .then((data) => {
        if (this.entries.get(key)?.promise === promise) {
          this.remember(key, { data, at: this.now(), error: null });
        }
        return data;
      })
      .catch((err) => {
        if (this.entries.get(key)?.promise === promise) {
          this.remember(key, {
            data: entry?.data ?? null,
            at: this.now(),
            error: message(err),
          });
        }
        throw err;
      })
      .finally(() => {
        const current = this.entries.get(key);
        if (current?.promise === promise) {
          delete current.promise;
        }
      });
    this.remember(key, {
      data: entry?.data ?? null,
      at: entry?.at ?? 0,
      error: entry?.error ?? null,
      promise,
    });
    return promise;
  }

  invalidate(prefix: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  private touch(key: string, entry: CacheEntry): void {
    // Re-insert to mark the entry as most recently used.
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private remember(key: string, entry: CacheEntry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.enforceGroupLimit(key);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  private enforceGroupLimit(key: string): void {
    for (const [prefix, max] of Object.entries(this.groupLimits)) {
      if (!key.startsWith(prefix)) continue;
      const keys = [...this.entries.keys()].filter((candidate) => candidate.startsWith(prefix));
      for (const stale of keys.slice(0, Math.max(0, keys.length - max))) {
        this.entries.delete(stale);
      }
    }
  }
}

/** Shared cache for the app's data hooks. */
export const cache = new ResponseCache({ limit: 100, groupLimits: { 'memory:': 20 } });
