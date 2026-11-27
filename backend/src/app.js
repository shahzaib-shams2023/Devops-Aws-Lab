/**
 * Express Application Factory
 * -----------------------------------------------------------------------------
 * Separating `createApp(db)` from `server.js` (which opens a network port)
 * lets tests spin up the HTTP API cleanly without side effects.
 */

import express from 'express';
import cors from 'cors';
import { createTasksRouter } from './routes/tasks.js';

const TRANSIENT_DB_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  '57P01', // PostgreSQL shutting down
  '57P03'  // PostgreSQL starting up
]);

export function createApp(db, options = {}) {
  const app = express();
  const appVersion = options.appVersion ?? process.env.APP_VERSION ?? 'v1-local';
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173';
  const redisCache = options.redisCache ?? null;
  const taskCache = options.taskCache ?? null;
  const kafkaProducer = options.kafkaProducer ?? null;

  // CORS allows our React dev server (localhost:5173) to call our API (localhost:4000).
  // Once behind Nginx reverse proxy in Stage 2, frontend and API share one origin.
  app.use(cors({ origin: corsOrigin }));

  // Limit JSON payload size to protect the server from oversized request attacks.
  app.use(express.json({ limit: '100kb' }));

  // Lightweight access logger: records method, URL, status, and latency.
  // Never log request bodies or Authorization headers so secrets stay out of logs.
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      console.log(`[HTTP] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`);
    });
    next();
  });

  app.get('/', (_req, res) => {
    res.json({
      service: 'TaskFlow API',
      version: appVersion,
      stage: 1
    });
  });

  /**
   * Health Check Endpoint (/health)
   * ---------------------------------------------------------------------------
   * Real-world concept:
   *   Load balancers (like AWS ALB), Docker HEALTHCHECK, and Kubernetes probes
   *   poll `/health` periodically.
   *   - Returns 200 OK when the API and PostgreSQL are ready to serve traffic.
   *   - Returns 503 Service Unavailable if PostgreSQL is unreachable so load
   *     balancers stop routing traffic here until the database recovers.
   */
  app.get('/health', async (_req, res) => {
    const dbStatus = await db.checkHealth();
    const redisStatus = redisCache ? await redisCache.checkHealth() : { ok: false, error: 'not_configured' };
    const kafkaStatus = kafkaProducer ? await kafkaProducer.checkHealth() : { ok: false, error: 'not_configured' };
    // API remains 200 OK as long as PostgreSQL (source of truth) is healthy;
    // Redis and Kafka failures degrade caching/async events without taking down reads/writes.
    const statusCode = dbStatus.ok ? 200 : 503;

    res.status(statusCode).json({
      status: dbStatus.ok ? 'ok' : 'degraded',
      version: appVersion,
      timestamp: new Date().toISOString(),
      dependencies: {
        database: dbStatus.ok ? 'connected' : 'disconnected',
        redis: redisStatus.ok ? 'connected' : 'disconnected',
        kafka: kafkaStatus.ok ? 'connected' : 'disconnected'
      }
    });
  });

  app.use('/api/tasks', createTasksRouter(db, { taskCache, kafkaProducer }));

  // Catch-all for unknown routes
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found.' });
  });

  // Centralized error handler: catches unexpected exceptions from routes and
  // returns safe, beginner-friendly responses without leaking internal stack traces.
  app.use((err, _req, res, _next) => {
    console.error('[API Error]', err.message);

    const isTransientDbError =
      TRANSIENT_DB_ERROR_CODES.has(err.code) ||
      err.message?.includes('ECONNREFUSED') ||
      err.message?.includes('Connection terminated');

    if (isTransientDbError) {
      return res.status(503).json({
        error: 'Database is temporarily unavailable. Check that PostgreSQL is running and try again.'
      });
    }

    return res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

