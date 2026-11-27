/**
 * TaskFlow Kafka Consumer Worker Entry Point
 * -----------------------------------------------------------------------------
 * Joins consumer group `taskflow-activity-group` and listens to `taskflow.events`.
 * Each consumed event is recorded in PostgreSQL's `task_activities` table.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { Kafka, logLevel } from 'kafkajs';
import { processTaskEvent } from './processor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const { Pool } = pg;

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? 'taskflow',
  user: process.env.PGUSER ?? 'taskflow_user',
  password: process.env.PGPASSWORD ?? 'taskflow_dev_password',
  max: 5
});

const brokers = (process.env.KAFKA_BROKERS ?? 'localhost:29092')
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean);
const topic = process.env.KAFKA_TOPIC ?? 'taskflow.events';
const groupId = process.env.KAFKA_CONSUMER_GROUP ?? 'taskflow-activity-group';

const kafka = new Kafka({
  clientId: 'taskflow-activity-worker',
  brokers,
  logLevel: logLevel.WARN
});

const consumer = kafka.consumer({ groupId });

async function start() {
  await consumer.connect();
  await consumer.subscribe({ topic, fromBeginning: true });

  console.log(`[Kafka Consumer] Subscribed to "${topic}" in group "${groupId}"`);

  await consumer.run({
    eachMessage: async ({ partition, message }) => {
      const raw = message.value?.toString();
      if (!raw) return;

      const event = JSON.parse(raw);
      const outcome = await processTaskEvent(db, event);

      console.log(
        `[Kafka Consumer] ${outcome.duplicate ? 'Duplicate skipped' : 'Recorded'} ` +
          `${event.eventType} for "${event.taskTitle}" ` +
          `(partition=${partition}, offset=${message.offset}, eventId=${event.eventId})`
      );
    }
  });
}

async function shutdown(signal) {
  console.log(`[Kafka Consumer] Received ${signal}, disconnecting...`);
  await consumer.disconnect().catch(() => {});
  await db.end().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  console.error('[Kafka Consumer] Fatal startup error:', err.message);
  process.exit(1);
});

