/**
 * Task List Cache Service: Cache-Aside + Stale-While-Revalidate (SWR) + Lock
 * -----------------------------------------------------------------------------
 * Concepts demonstrated:
 *   1. Cache-Aside:
 *      The application checks Redis first. On a MISS, the app fetches from
 *      PostgreSQL and writes the result into Redis for future reads.
 *   2. TTL (Time To Live):
 *      Every cached entry has a hard expiration (`CACHE_TTL_SECONDS`, default 30s)
 *      so stale data can never live forever if an invalidation is missed.
 *   3. Stale-While-Revalidate (SWR):
 *      - Age < CACHE_FRESH_SECONDS (10s): Fresh hit -> return immediately.
 *      - 10s <= Age < 30s: Stale hit -> return stale data immediately for fast
 *        latency, AND refresh from PostgreSQL asynchronously in the background.
 *      - Age >= 30s (expired): Cache miss -> fetch synchronously from PostgreSQL.
 *   4. Cache Stampede Prevention (Distributed Lock):
 *      If 50 users hit a stale key at the exact same millisecond, only ONE
 *      request acquires `lock:tasks:list:v1` (`SET NX EX 5`) and queries
 *      PostgreSQL. The other 49 skip the refresh.
 *   5. Cache Invalidation:
 *      Any write (POST, PUT, PATCH, DELETE) deletes `tasks:list:v1` AFTER the
 *      PostgreSQL transaction commits so users immediately see their changes.
 */

import crypto from 'node:crypto';

export const TASKS_CACHE_KEY = 'tasks:list:v1';
export const TASKS_LOCK_KEY = 'lock:tasks:list:v1';

export function createTaskCache(redisCache, options = {}) {
  const freshSeconds = Number(options.freshSeconds ?? process.env.CACHE_FRESH_SECONDS ?? 10);
  const ttlSeconds = Number(options.ttlSeconds ?? process.env.CACHE_TTL_SECONDS ?? 30);
  const nowFn = options.nowFn ?? Date.now;

  async function refreshInBackground(fetchFromDb) {
    const token = crypto.randomUUID();
    const acquired = await redisCache.acquireLock(TASKS_LOCK_KEY, token, 5);
    if (!acquired) {
      // Another concurrent request already holds the refresh lock -> stampede avoided!
      console.log('[Cache] SWR background refresh skipped (lock held by another worker).');
      return;
    }

    try {
      console.log('[Cache] SWR lock acquired -> refreshing tasks from PostgreSQL...');
      const tasks = await fetchFromDb();
      const payload = JSON.stringify({ tasks, cachedAt: nowFn() });
      await redisCache.set(TASKS_CACHE_KEY, payload, ttlSeconds);
      console.log('[Cache] SWR background refresh complete.');
    } catch (err) {
      console.warn(`[Cache] SWR background refresh failed: ${err.message}`);
    } finally {
      await redisCache.releaseLock(TASKS_LOCK_KEY, token);
    }
  }

  async function getTasks(fetchFromDb) {
    // Graceful fallback if Redis is disabled or temporarily down
    if (!redisCache || !redisCache.isAvailable()) {
      const tasks = await fetchFromDb();
      return { tasks, cacheStatus: 'BYPASS-REDIS-DOWN' };
    }

    const raw = await redisCache.get(TASKS_CACHE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        const ageSeconds = Math.max(0, (nowFn() - parsed.cachedAt) / 1000);

        if (ageSeconds < freshSeconds) {
          // Cache Hit (Fresh): zero PostgreSQL queries needed
          return {
            tasks: parsed.tasks,
            cacheStatus: 'HIT-FRESH',
            ageSeconds: Number(ageSeconds.toFixed(1))
          };
        }

        // Cache Hit (Stale): serve stale data immediately and refresh in background
        void refreshInBackground(fetchFromDb);
        return {
          tasks: parsed.tasks,
          cacheStatus: 'HIT-STALE',
          ageSeconds: Number(ageSeconds.toFixed(1))
        };
      } catch {
        // Corrupt JSON in cache -> treat as miss and overwrite
      }
    }

    // Cache Miss: query PostgreSQL (source of truth) and populate Redis
    const tasks = await fetchFromDb();
    const payload = JSON.stringify({ tasks, cachedAt: nowFn() });
    await redisCache.set(TASKS_CACHE_KEY, payload, ttlSeconds);

    return {
      tasks,
      cacheStatus: 'MISS',
      ageSeconds: 0
    };
  }

  async function invalidateTasks() {
    if (!redisCache || !redisCache.isAvailable()) return;
    await redisCache.del(TASKS_CACHE_KEY);
    console.log(`[Cache] Invalidated ${TASKS_CACHE_KEY} after database write.`);
  }

  return {
    getTasks,
    invalidateTasks
  };
}

