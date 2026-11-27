/**
 * Redis Client Configuration (Tier 3: In-Memory Cache)
 * -----------------------------------------------------------------------------
 * Real-world concept:
 *   Redis stores key-value data in RAM, making reads ~10-50x faster than disk-
 *   backed SQL queries. Unlike PostgreSQL, Redis here is an EPHEMERAL cache:
 *   if Redis restarts or runs out of memory, the application MUST continue
 *   serving requests directly from PostgreSQL without crashing.
 *
 * Failure behavior:
 *   Every helper catches Redis connection/timeout errors and returns `null` or
 *   `false` so a Redis outage degrades latency slightly instead of causing 500s.
 */

import { createClient } from 'redis';

export function createRedisCache(overrides = {}) {
  const url = overrides.url ?? process.env.REDIS_URL ?? 'redis://localhost:6379';

  const client = createClient({
    url,
    socket: {
      connectTimeout: 2000,
      // Exponential-ish backoff capped at 5s so we reconnect automatically once
      // Redis comes back without flooding logs.
      reconnectStrategy: (retries) => Math.min(retries * 500, 5000)
    }
  });

  let available = false;

  client.on('ready', () => {
    available = true;
    console.log('[Redis] Connected and ready for caching.');
  });

  client.on('end', () => {
    available = false;
  });

  client.on('error', (err) => {
    available = false;
    // Log succinctly without crashing Node.js
    console.warn(`[Redis] Connection warning: ${err.message}`);
  });

  async function connect() {
    try {
      if (!client.isOpen) {
        await client.connect();
      }
    } catch (err) {
      available = false;
      console.warn(`[Redis] Could not connect on startup (${err.message}). Falling back to PostgreSQL.`);
    }
  }

  function isAvailable() {
    return available && client.isReady;
  }

  async function get(key) {
    if (!isAvailable()) return null;
    try {
      return await client.get(key);
    } catch (err) {
      console.warn(`[Redis] GET ${key} failed: ${err.message}`);
      return null;
    }
  }

  async function set(key, value, ttlSeconds) {
    if (!isAvailable()) return false;
    try {
      await client.set(key, value, { EX: ttlSeconds });
      return true;
    } catch (err) {
      console.warn(`[Redis] SET ${key} failed: ${err.message}`);
      return false;
    }
  }

  async function del(key) {
    if (!isAvailable()) return false;
    try {
      await client.del(key);
      return true;
    } catch (err) {
      console.warn(`[Redis] DEL ${key} failed: ${err.message}`);
      return false;
    }
  }

  /**
   * Acquires a short-lived distributed lock using Redis `SET key token NX EX ttl`.
   * - `NX`: Only set if the key does NOT already exist (atomic mutual exclusion).
   * - `EX`: Auto-expires after `ttlSeconds` so a crashed worker never deadlocks.
   */
  async function acquireLock(lockKey, token, ttlSeconds = 5) {
    if (!isAvailable()) return false;
    try {
      const result = await client.set(lockKey, token, { NX: true, EX: ttlSeconds });
      return result === 'OK';
    } catch (err) {
      console.warn(`[Redis] Lock acquire failed: ${err.message}`);
      return false;
    }
  }

  /**
   * Releases a lock ONLY if its stored token matches ours, preventing one slow
   * worker from accidentally deleting another worker's newer lock.
   */
  async function releaseLock(lockKey, token) {
    if (!isAvailable()) return;
    try {
      const current = await client.get(lockKey);
      if (current === token) {
        await client.del(lockKey);
      }
    } catch (err) {
      console.warn(`[Redis] Lock release failed: ${err.message}`);
    }
  }

  async function checkHealth() {
    if (!client.isReady) {
      return { ok: false, error: 'not_connected' };
    }
    try {
      await client.ping();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function close() {
    if (client.isOpen) {
      await client.quit().catch(() => client.disconnect());
    }
  }

  return {
    connect,
    isAvailable,
    get,
    set,
    del,
    acquireLock,
    releaseLock,
    checkHealth,
    close
  };
}

