import { describe, expect, it } from 'vitest';
import { ResponseCache } from './cache';

describe('ResponseCache', () => {
  it('caches loaded values and reuses them within TTL', async () => {
    let clock = 1000;
    const cache = new ResponseCache({ now: () => clock });
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return { n: calls };
    };

    await expect(cache.load('settings', loader, 500)).resolves.toEqual({ n: 1 });
    expect(cache.peek<{ n: number }>('settings')).toEqual({ n: 1 });
    expect(cache.fresh<{ n: number }>('settings', 500)).toEqual({ n: 1 });

    clock += 200;
    await expect(cache.load('settings', loader, 500)).resolves.toEqual({ n: 1 });
    expect(calls).toBe(1);

    // After TTL the next call refetches and replaces the value.
    clock += 400;
    expect(cache.fresh<{ n: number }>('settings', 500)).toBeNull();
    await expect(cache.load('settings', loader, 500)).resolves.toEqual({ n: 2 });
    expect(calls).toBe(2);
  });

  it('deduplicates in-flight requests', async () => {
    const cache = new ResponseCache();
    let calls = 0;
    let release!: (value: string) => void;
    const loader = () => {
      calls += 1;
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    };

    const first = cache.load('keys', loader, 1000);
    const second = cache.load('keys', loader, 1000);
    expect(calls).toBe(1);
    release('done');
    await expect(Promise.all([first, second])).resolves.toEqual(['done', 'done']);
  });

  it('force reload (ttl <= 0) starts a new request and ignores stale results', async () => {
    const cache = new ResponseCache();
    let calls = 0;
    const releases: Array<(value: string) => void> = [];
    const loader = () => {
      calls += 1;
      return new Promise<string>((resolve) => {
        releases.push(resolve);
      });
    };

    const first = cache.load('keys', loader, 1000);
    const second = cache.load('keys', loader, 0);
    expect(calls).toBe(2);

    // The newer request finishes first and becomes the cached value.
    releases[1]('fresh');
    await expect(second).resolves.toBe('fresh');
    // The stale in-flight request finishing later must not overwrite it.
    releases[0]('stale');
    await expect(first).resolves.toBe('stale');
    expect(cache.peek<string>('keys')).toBe('fresh');

    // Same with a failed forced reload: it must not keep waiting for the old promise.
    const pending = cache.load('keys', loader, 0);
    const forced = cache.load('keys', loader, 0);
    expect(calls).toBe(4);
    releases[3]('newest');
    await expect(forced).resolves.toBe('newest');
    releases[2]('old');
    await expect(pending).resolves.toBe('old');
    expect(cache.peek<string>('keys')).toBe('newest');
  });

  it('keeps the previous value when a refresh fails', async () => {
    const cache = new ResponseCache();
    await cache.load('keys', async () => 'good', 0);
    await expect(
      cache.load(
        'keys',
        async () => {
          throw new Error('network down');
        },
        0,
      ),
    ).rejects.toThrow('network down');
    expect(cache.peek<string>('keys')).toBe('good');
  });

  it('evicts least recently used entries above the limit', async () => {
    const cache = new ResponseCache({ limit: 3 });
    for (const key of ['a', 'b', 'c']) {
      await cache.load(key, async () => key, 1000);
    }
    // Touch "a" so "b" becomes the oldest.
    expect(cache.peek<string>('a')).toBe('a');
    await cache.load('d', async () => 'd', 1000);
    expect(cache.keys()).toEqual(['c', 'a', 'd']);
  });

  it('caps grouped entries and can invalidate by prefix', async () => {
    const cache = new ResponseCache({ limit: 50, groupLimits: { 'memory:': 2 } });
    for (const query of ['one', 'two', 'three']) {
      await cache.load(`memory:${query}`, async () => query, 1000);
    }
    expect(cache.keys()).toEqual(['memory:two', 'memory:three']);
    await cache.load('settings', async () => 'ok', 1000);
    cache.invalidate('memory:');
    expect(cache.keys()).toEqual(['settings']);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
