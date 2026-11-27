/**
 * TaskFlow Backend Entry Point
 * -----------------------------------------------------------------------------
 * Starts the HTTP server, initializes the PostgreSQL schema if reachable,
 * and handles SIGINT/SIGTERM for clean container shutdowns.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createDatabase } from './config/db.js';
import { createRedisCache } from './config/redis.js';
import { createKafkaProducer } from './config/kafka.js';
import { createTaskCache } from './services/taskCache.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root `.env` during local development; in Docker/Kubernetes, env vars
// are injected directly by the container runtime.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const port = Number(process.env.PORT ?? 4000);
const db = createDatabase();
const redisCache = createRedisCache();
const taskCache = createTaskCache(redisCache);
const kafkaProducer = createKafkaProducer();
const app = createApp(db, { redisCache, taskCache, kafkaProducer });

async function start() {
  try {
    await db.initSchema();
    console.log('[DB] Connected to PostgreSQL and verified schema.');
  } catch (err) {
    // Resilience: start the HTTP server even if PostgreSQL is still booting.
    // `/health` will report 503 until PostgreSQL accepts connections.
    console.warn(`[DB] Warning: Could not connect to PostgreSQL on startup (${err.message}).`);
    console.warn('[DB] API will stay running and retry automatically on incoming requests.');
  }

  // Non-fatal Redis & Kafka connections: API degrades gracefully if either is down.
  await Promise.all([redisCache.connect(), kafkaProducer.connect()]);

  const server = app.listen(port, () => {
    console.log(`[API] TaskFlow backend listening on http://localhost:${port}`);
  });

  /**
   * Graceful Shutdown:
   * When Docker (`docker stop`) or Kubernetes terminates a container, it sends
   * SIGTERM. Closing the HTTP server first lets in-flight requests finish before
   * closing PostgreSQL, Redis, and Kafka connections cleanly.
   */
  async function shutdown(signal) {
    console.log(`\n[API] Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await Promise.all([db.close(), redisCache.close(), kafkaProducer.close()]);
      console.log('[API] HTTP server, database pool, Redis, and Kafka producer closed.');
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();

