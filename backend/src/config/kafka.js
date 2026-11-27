/**
 * Apache Kafka Producer Configuration (Tier 3: Event Streaming)
 * -----------------------------------------------------------------------------
 * Real-world concept:
 *   Instead of the API synchronously doing every side effect (recording audit
 *   logs, updating analytics, sending emails), the API publishes a durable
 *   EVENT ("task.created") to a Kafka topic (`taskflow.events`).
 *
 *   Key properties:
 *   - Partitioning by `key: String(taskId)` guarantees all events for the same
 *     task land in the same partition in strict chronological order.
 *   - `eventId` (UUID) lets downstream consumers deduplicate redelivered events
 *     (idempotency).
 *
 * Failure behavior:
 *   If Kafka is temporarily unreachable, `publishTaskEvent()` catches the error
 *   and returns `{ published: false }` so the API still saves the task in
 *   PostgreSQL instead of failing the user's request.
 */

import crypto from 'node:crypto';
import { Kafka, logLevel } from 'kafkajs';

export function createKafkaProducer(overrides = {}) {
  const brokers = (overrides.brokers ?? process.env.KAFKA_BROKERS ?? 'localhost:29092')
    .split(',')
    .map((b) => b.trim())
    .filter(Boolean);
  const topic = overrides.topic ?? process.env.KAFKA_TOPIC ?? 'taskflow.events';

  const kafka = new Kafka({
    clientId: 'taskflow-backend',
    brokers,
    logLevel: logLevel.WARN,
    connectionTimeout: 3000,
    requestTimeout: 5000
  });

  const producer = kafka.producer();
  let connected = false;

  async function connect() {
    try {
      await producer.connect();
      connected = true;
      console.log(`[Kafka] Producer connected to ${brokers.join(', ')} (topic: ${topic}).`);
    } catch (err) {
      connected = false;
      console.warn(`[Kafka] Producer failed to connect on startup (${err.message}).`);
    }
  }

  async function publishTaskEvent({ eventType, taskId, taskTitle, details }) {
    const event = {
      eventId: crypto.randomUUID(),
      eventType,
      taskId,
      taskTitle,
      details,
      occurredAt: new Date().toISOString()
    };

    try {
      if (!connected) {
        await producer.connect();
        connected = true;
      }

      await producer.send({
        topic,
        messages: [
          {
            // Partition key ensures ordering per task ID
            key: String(taskId),
            value: JSON.stringify(event)
          }
        ]
      });

      return { published: true, event };
    } catch (err) {
      connected = false;
      console.warn(`[Kafka] Failed to publish ${eventType} (${err.message}).`);
      return { published: false, event };
    }
  }

  async function checkHealth() {
    return connected ? { ok: true } : { ok: false, error: 'not_connected' };
  }

  async function close() {
    if (connected) {
      await producer.disconnect().catch(() => {});
      connected = false;
    }
  }

  return {
    connect,
    publishTaskEvent,
    checkHealth,
    close
  };
}

