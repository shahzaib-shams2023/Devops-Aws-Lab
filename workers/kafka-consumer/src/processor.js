/**
 * Idempotent Kafka Event Processor
 * -----------------------------------------------------------------------------
 * Real-world concept:
 *   Kafka provides AT-LEAST-ONCE delivery. If this consumer crashes right after
 *   writing to PostgreSQL but before committing its offset to Kafka, Kafka will
 *   redeliver the same event when the consumer restarts.
 *
 *   Using `event_id` + `ON CONFLICT (event_id) DO NOTHING` makes processing
 *   IDEMPOTENT: processing the same event twice produces the exact same result
 *   as processing it once—no duplicate audit rows!
 */

const EVENT_TO_ACTION = {
  'task.created': 'created',
  'task.updated': 'updated',
  'task.completed': 'completed',
  'task.reopened': 'reopened',
  'task.deleted': 'deleted'
};

export async function processTaskEvent(db, event) {
  const action = EVENT_TO_ACTION[event.eventType] ?? event.eventType;
  // Deleted tasks no longer exist in `tasks`, so task_id must be NULL to satisfy
  // the foreign key constraint while still preserving `task_title` in history.
  const taskIdForFk = action === 'deleted' ? null : event.taskId;

  try {
    const res = await db.query(
      `INSERT INTO task_activities (task_id, task_title, action, details, event_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING id`,
      [taskIdForFk, event.taskTitle, action, `${event.details} (via Kafka)`, event.eventId]
    );
    return { inserted: res.rowCount > 0, duplicate: res.rowCount === 0 };
  } catch (err) {
    // Edge case: if a task was created and then deleted BEFORE the consumer
    // processed `task.created`, PostgreSQL raises FK violation 23503.
    // Retry with `task_id = null` so the historical event is still recorded!
    if (err.code === '23503') {
      const retry = await db.query(
        `INSERT INTO task_activities (task_id, task_title, action, details, event_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING id`,
        [null, event.taskTitle, action, `${event.details} (via Kafka)`, event.eventId]
      );
      return { inserted: retry.rowCount > 0, duplicate: retry.rowCount === 0 };
    }
    throw err;
  }
}

