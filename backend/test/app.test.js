/**
 * Stage 1 API Tests (using Node's built-in `node:test` runner — zero extra dependencies)
 * -----------------------------------------------------------------------------
 * Tests HTTP status codes, input validation, health checks, and task CRUD
 * flows against a lightweight in-memory mock DB so CI and local checks work
 * even before PostgreSQL is installed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createTaskCache } from '../src/services/taskCache.js';

function createMockDb({ healthy = true } = {}) {
  let nextTaskId = 1;
  let nextActivityId = 1;
  const tasks = [];
  const activities = [];

  const mockClient = {
    async query(sql, params = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO tasks')) {
        const [title, description] = params;
        const now = new Date().toISOString();
        const task = {
          id: nextTaskId++,
          title,
          description,
          completed: false,
          created_at: now,
          updated_at: now
        };
        tasks.unshift(task);
        return { rows: [task] };
      }
      if (sql.startsWith('UPDATE tasks') && sql.includes('NOT completed')) {
        const [id] = params;
        const found = tasks.find((t) => t.id === id);
        if (!found) return { rows: [] };
        found.completed = !found.completed;
        found.updated_at = new Date().toISOString();
        return { rows: [{ ...found }] };
      }
      if (sql.startsWith('UPDATE tasks')) {
        const [title, description, id] = params;
        const found = tasks.find((t) => t.id === id);
        if (!found) return { rows: [] };
        found.title = title;
        found.description = description;
        found.updated_at = new Date().toISOString();
        return { rows: [{ ...found }] };
      }
      if (sql.startsWith('DELETE FROM tasks')) {
        const [id] = params;
        const index = tasks.findIndex((t) => t.id === id);
        if (index === -1) return { rows: [] };
        const [removed] = tasks.splice(index, 1);
        return { rows: [{ id: removed.id, title: removed.title }] };
      }
      if (sql.startsWith('INSERT INTO task_activities')) {
        const [taskId, taskTitle, action, details] = params;
        const entry = {
          id: nextActivityId++,
          task_id: taskId,
          task_title: taskTitle,
          action,
          details,
          created_at: new Date().toISOString()
        };
        activities.unshift(entry);
        return { rows: [entry] };
      }
      throw new Error(`Unexpected mock client SQL: ${sql}`);
    }
  };

  return {
    async checkHealth() {
      return healthy ? { ok: true } : { ok: false, error: 'ECONNREFUSED' };
    },
    async query(sql, params = []) {
      if (sql.includes('FROM tasks')) {
        return { rows: [...tasks] };
      }
      if (sql.includes('FROM task_activities')) {
        return { rows: [...activities] };
      }
      if (sql.startsWith('INSERT INTO task_activities')) {
        return mockClient.query(sql, params);
      }
      throw new Error(`Unexpected mock query SQL: ${sql}`);
    },
    async withTransaction(fn) {
      return fn(mockClient);
    }
  };
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET /health returns 200 when database is connected and 503 when disconnected', async () => {
  await withServer(createApp(createMockDb({ healthy: true })), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.dependencies.database, 'connected');
  });

  await withServer(createApp(createMockDb({ healthy: false })), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, 'degraded');
    assert.equal(body.dependencies.database, 'disconnected');
  });
});

test('Task CRUD lifecycle and activity history work end-to-end', async () => {
  await withServer(createApp(createMockDb()), async (baseUrl) => {
    // Reject empty title
    const badRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' })
    });
    assert.equal(badRes.status, 400);

    // Create task
    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Learn Docker', description: 'Stage 2 prep' })
    });
    assert.equal(createRes.status, 201);
    const { task } = await createRes.json();
    assert.equal(task.title, 'Learn Docker');
    assert.equal(task.completed, false);

    // Toggle completion
    const patchRes = await fetch(`${baseUrl}/api/tasks/${task.id}/complete`, {
      method: 'PATCH'
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.task.completed, true);

    // Update task
    const putRes = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Learn Docker Compose', description: 'Updated' })
    });
    assert.equal(putRes.status, 200);
    const updated = await putRes.json();
    assert.equal(updated.task.title, 'Learn Docker Compose');

    // Delete task
    const delRes = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: 'DELETE'
    });
    assert.equal(delRes.status, 200);

    // Verify activity history recorded all 4 actions
    const actRes = await fetch(`${baseUrl}/api/tasks/activities`);
    assert.equal(actRes.status, 200);
    const { activities } = await actRes.json();
    assert.equal(activities.length, 4);
    assert.deepEqual(
      activities.map((a) => a.action),
      ['deleted', 'updated', 'completed', 'created']
    );
  });
});

function createMockRedis({ available = true } = {}) {
  const store = new Map();
  return {
    isAvailable: () => available,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
      return true;
    },
    async del(key) {
      store.delete(key);
      return true;
    },
    async acquireLock(lockKey, token) {
      if (store.has(lockKey)) return false;
      store.set(lockKey, token);
      return true;
    },
    async releaseLock(lockKey, token) {
      if (store.get(lockKey) === token) {
        store.delete(lockKey);
      }
    }
  };
}

test('TaskCache implements Cache-Aside, SWR, stampede lock, invalidation, and Redis-down fallback', async () => {
  let fakeNow = 1_000_000;
  let dbCalls = 0;
  let dbRows = [{ id: 1, title: 'Initial' }];
  const mockRedis = createMockRedis({ available: true });
  const cache = createTaskCache(mockRedis, {
    freshSeconds: 10,
    ttlSeconds: 30,
    nowFn: () => fakeNow
  });

  const fetchDb = async () => {
    dbCalls += 1;
    return dbRows;
  };

  // 1. Cold cache -> MISS
  const first = await cache.getTasks(fetchDb);
  assert.equal(first.cacheStatus, 'MISS');
  assert.equal(dbCalls, 1);

  // 2. Within 10s -> HIT-FRESH (no extra DB call)
  fakeNow += 4_000;
  const second = await cache.getTasks(fetchDb);
  assert.equal(second.cacheStatus, 'HIT-FRESH');
  assert.equal(dbCalls, 1);

  // 3. Past 10s (stale) -> two concurrent calls return HIT-STALE immediately,
  //    but Redis lock ensures only ONE background DB refresh runs!
  dbRows = [{ id: 1, title: 'Refreshed in background' }];
  fakeNow += 12_000;
  const [staleA, staleB] = await Promise.all([cache.getTasks(fetchDb), cache.getTasks(fetchDb)]);
  assert.equal(staleA.cacheStatus, 'HIT-STALE');
  assert.equal(staleB.cacheStatus, 'HIT-STALE');
  assert.equal(staleA.tasks[0].title, 'Initial');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(dbCalls, 2);

  // 4. Subsequent read sees fresh background-refreshed data
  const fourth = await cache.getTasks(fetchDb);
  assert.equal(fourth.cacheStatus, 'HIT-FRESH');
  assert.equal(fourth.tasks[0].title, 'Refreshed in background');

  // 5. Invalidation clears key -> next read is MISS
  await cache.invalidateTasks();
  const fifth = await cache.getTasks(fetchDb);
  assert.equal(fifth.cacheStatus, 'MISS');
  assert.equal(dbCalls, 3);

  // 6. Redis down -> graceful BYPASS-REDIS-DOWN fallback to PostgreSQL
  const downCache = createTaskCache(createMockRedis({ available: false }));
  const fallback = await downCache.getTasks(fetchDb);
  assert.equal(fallback.cacheStatus, 'BYPASS-REDIS-DOWN');
  assert.equal(dbCalls, 4);
});

