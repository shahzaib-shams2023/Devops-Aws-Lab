import test from 'node:test';
import assert from 'node:assert/strict';
import { processTaskEvent } from '../src/processor.js';

test('processTaskEvent deduplicates redelivered events by event_id (idempotency)', async () => {
  const seenEventIds = new Set();
  const mockDb = {
    async query(_sql, params) {
      const eventId = params[4];
      if (seenEventIds.has(eventId)) {
        return { rowCount: 0 };
      }
      seenEventIds.add(eventId);
      return { rowCount: 1 };
    }
  };

  const event = {
    eventId: 'evt-123',
    eventType: 'task.created',
    taskId: 10,
    taskTitle: 'Study Kafka',
    details: 'Task created in PostgreSQL'
  };

  const first = await processTaskEvent(mockDb, event);
  assert.equal(first.inserted, true);
  assert.equal(first.duplicate, false);

  // Simulate Kafka redelivering the exact same message after a consumer restart
  const second = await processTaskEvent(mockDb, event);
  assert.equal(second.inserted, false);
  assert.equal(second.duplicate, true);
});

