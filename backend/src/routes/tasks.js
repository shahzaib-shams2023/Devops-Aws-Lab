/**
 * TaskFlow REST API Routes (Tier 2: Application Layer)
 * -----------------------------------------------------------------------------
 * Responsibilities of this layer:
 *   1. Validate untrusted input from clients (never trust browser data).
 *   2. Execute business logic and coordinate database transactions.
 *   3. Return clear HTTP status codes (200, 201, 400, 404, 503).
 *
 * Notice we pass `db` into `createTasksRouter(db)` (Dependency Injection).
 * This keeps routing logic decoupled from how the database is created and
 * allows unit tests to pass a fast in-memory mock database.
 */

import { Router } from 'express';

function parseTaskId(rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function validateTaskInput(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';

  if (!title) {
    return { error: 'Task title is required and cannot be empty.' };
  }
  if (title.length > 200) {
    return { error: 'Task title must be 200 characters or fewer.' };
  }
  if (description.length > 2000) {
    return { error: 'Task description must be 2000 characters or fewer.' };
  }

  return { title, description };
}

export function createTasksRouter(db, optionsOrCache = null) {
  const router = Router();
  const isOptionsObj =
    optionsOrCache &&
    (Object.hasOwn(optionsOrCache, 'taskCache') || Object.hasOwn(optionsOrCache, 'kafkaProducer'));
  const taskCache = isOptionsObj ? optionsOrCache.taskCache : optionsOrCache;
  const kafkaProducer = isOptionsObj ? optionsOrCache.kafkaProducer : null;

  /**
   * Publishes a domain event to Kafka so the decoupled `kafka-consumer` worker
   * records the audit log asynchronously. Falls back to a direct PostgreSQL
   * insert if Kafka is not configured or temporarily offline.
   */
  async function emitTaskEvent({ eventType, action, taskId, taskTitle, details }) {
    if (kafkaProducer) {
      const { published } = await kafkaProducer.publishTaskEvent({
        eventType,
        taskId,
        taskTitle,
        details
      });
      if (published) return;
    }

    const fkId = action === 'deleted' ? null : taskId;
    await db.query(
      `INSERT INTO task_activities (task_id, task_title, action, details)
       VALUES ($1, $2, $3, $4)`,
      [fkId, taskTitle, action, details]
    );
  }

  async function fetchTasksFromPostgres() {
    const result = await db.query(
      `SELECT id, title, description, completed, created_at, updated_at
       FROM tasks
       ORDER BY created_at DESC, id DESC`
    );
    return result.rows;
  }

  /**
   * GET /api/tasks
   * Uses Redis Cache-Aside + Stale-While-Revalidate when Redis is available,
   * and falls back cleanly to PostgreSQL if Redis is down.
   * Sets `X-Cache` header so you can inspect HIT-FRESH / HIT-STALE / MISS.
   */
  router.get('/', async (_req, res) => {
    if (!taskCache) {
      const tasks = await fetchTasksFromPostgres();
      res.setHeader('X-Cache', 'BYPASS');
      return res.json({ tasks, meta: { cacheStatus: 'BYPASS' } });
    }

    const { tasks, cacheStatus, ageSeconds } = await taskCache.getTasks(fetchTasksFromPostgres);
    res.setHeader('X-Cache', cacheStatus);
    return res.json({
      tasks,
      meta: { cacheStatus, ageSeconds }
    });
  });

  /**
   * GET /api/tasks/activities
   * Note: Declared BEFORE `/:id` so Express does not treat "activities" as a task ID.
   */
  router.get('/activities', async (_req, res) => {
    const result = await db.query(
      `SELECT id, task_id, task_title, action, details, created_at
       FROM task_activities
       ORDER BY created_at DESC, id DESC
       LIMIT 50`
    );
    res.json({ activities: result.rows });
  });

  /**
   * POST /api/tasks
   * Saves the task in PostgreSQL because PostgreSQL is our permanent source of truth.
   * Uses parameterized queries ($1, $2) to prevent SQL injection attacks.
   */
  router.post('/', async (req, res) => {
    const validated = validateTaskInput(req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const task = await db.withTransaction(async (client) => {
      const insertTask = await client.query(
        `INSERT INTO tasks (title, description)
         VALUES ($1, $2)
         RETURNING id, title, description, completed, created_at, updated_at`,
        [validated.title, validated.description]
      );
      return insertTask.rows[0];
    });

    // Invalidate cached task list AFTER PostgreSQL commit succeeds.
    if (taskCache) await taskCache.invalidateTasks();

    // Publish event to Kafka (or fallback to direct activity insert if Kafka is down).
    await emitTaskEvent({
      eventType: 'task.created',
      action: 'created',
      taskId: task.id,
      taskTitle: task.title,
      details: 'Task created in PostgreSQL'
    });

    return res.status(201).json({ task });
  });

  /**
   * PUT /api/tasks/:id
   * Updates a task's title and description.
   */
  router.put('/:id', async (req, res) => {
    const id = parseTaskId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }

    const validated = validateTaskInput(req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const updatedTask = await db.withTransaction(async (client) => {
      const updateResult = await client.query(
        `UPDATE tasks
         SET title = $1, description = $2, updated_at = NOW()
         WHERE id = $3
         RETURNING id, title, description, completed, created_at, updated_at`,
        [validated.title, validated.description, id]
      );
      return updateResult.rows[0] ?? null;
    });

    if (!updatedTask) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    if (taskCache) await taskCache.invalidateTasks();

    await emitTaskEvent({
      eventType: 'task.updated',
      action: 'updated',
      taskId: updatedTask.id,
      taskTitle: updatedTask.title,
      details: 'Task title/description updated'
    });

    return res.json({ task: updatedTask });
  });

  /**
   * PATCH /api/tasks/:id/complete
   * Marks a task completed or reopens it. If `completed` is omitted in the body,
   * it toggles the current state.
   */
  router.patch('/:id/complete', async (req, res) => {
    const id = parseTaskId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }

    const hasExplicitFlag = typeof req.body?.completed === 'boolean';

    const updatedTask = await db.withTransaction(async (client) => {
      const updateResult = hasExplicitFlag
        ? await client.query(
            `UPDATE tasks
             SET completed = $1, updated_at = NOW()
             WHERE id = $2
             RETURNING id, title, description, completed, created_at, updated_at`,
            [req.body.completed, id]
          )
        : await client.query(
            `UPDATE tasks
             SET completed = NOT completed, updated_at = NOW()
             WHERE id = $1
             RETURNING id, title, description, completed, created_at, updated_at`,
            [id]
          );

      return updateResult.rows[0] ?? null;
    });

    if (!updatedTask) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    if (taskCache) await taskCache.invalidateTasks();

    const action = updatedTask.completed ? 'completed' : 'reopened';
    await emitTaskEvent({
      eventType: updatedTask.completed ? 'task.completed' : 'task.reopened',
      action,
      taskId: updatedTask.id,
      taskTitle: updatedTask.title,
      details: `Task marked as ${action}`
    });

    return res.json({ task: updatedTask });
  });

  /**
   * DELETE /api/tasks/:id
   * Deletes the task while recording a deletion activity log first.
   */
  router.delete('/:id', async (req, res) => {
    const id = parseTaskId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }

    const deletedTask = await db.withTransaction(async (client) => {
      const deleteResult = await client.query(
        `DELETE FROM tasks
         WHERE id = $1
         RETURNING id, title`,
        [id]
      );
      return deleteResult.rows[0] ?? null;
    });

    if (!deletedTask) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    if (taskCache) await taskCache.invalidateTasks();

    await emitTaskEvent({
      eventType: 'task.deleted',
      action: 'deleted',
      taskId: deletedTask.id,
      taskTitle: deletedTask.title,
      details: `Task #${deletedTask.id} deleted`
    });

    return res.json({ deletedId: deletedTask.id });
  });

  return router;
}

