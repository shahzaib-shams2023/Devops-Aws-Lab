/**
 * PostgreSQL Database Configuration & Schema Initialization (Tier 3 Data Layer)
 * -----------------------------------------------------------------------------
 * Real-world concept:
 *   PostgreSQL is our durable "source of truth". Even if the Node.js API container
 *   crashes or restarts, tasks stored in PostgreSQL survive.
 *
 * How it works:
 *   Instead of opening and closing a brand-new TCP connection for every HTTP
 *   request (which is slow and can overwhelm the database), `pg.Pool` maintains
 *   a small pool of reusable database connections.
 *
 * Failure behavior:
 *   If PostgreSQL is temporarily unavailable when the API boots, we log a clear
 *   warning instead of crashing immediately. Each request checks `ensureReady()`
 *   so the API recovers automatically the moment PostgreSQL comes back online.
 */

import pg from 'pg';

const { Pool } = pg;

export function createDatabase(overrides = {}) {
  const pool = new Pool({
    host: overrides.host ?? process.env.PGHOST ?? 'localhost',
    port: Number(overrides.port ?? process.env.PGPORT ?? 5432),
    database: overrides.database ?? process.env.PGDATABASE ?? 'taskflow',
    user: overrides.user ?? process.env.PGUSER ?? 'taskflow_user',
    password: overrides.password ?? process.env.PGPASSWORD ?? 'taskflow_dev_password',
    // Keep at most 10 concurrent connections per API instance so we don't
    // exhaust PostgreSQL's connection limit when scaling horizontally later.
    max: 10,
    idleTimeoutMillis: 30000,
    // Fail fast (3s) when PostgreSQL is unreachable instead of hanging browser requests.
    connectionTimeoutMillis: 3000
  });

  // Prevent unhandled pool errors (e.g., PostgreSQL restarting underneath us)
  // from crashing the entire Node.js process.
  pool.on('error', (err) => {
    console.error('[DB Pool Error] Unexpected idle client error:', err.message);
  });

  let schemaInitialized = false;

  /**
   * Creates the required tables idempotently (`IF NOT EXISTS`).
   * In larger production teams, schema changes are managed with dedicated
   * migration tools (like Flyway, Prisma Migrate, or node-pg-migrate).
   */
  async function initSchema() {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS tasks (
          id SERIAL PRIMARY KEY,
          title VARCHAR(200) NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          completed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      // Separate audit/history table.
      // Notice `ON DELETE SET NULL` + `task_title` snapshot: when a user deletes
      // a task, PostgreSQL sets `task_id` to NULL while keeping the historical
      // log entry intact so we never lose audit history.
      await client.query(`
        CREATE TABLE IF NOT EXISTS task_activities (
          id SERIAL PRIMARY KEY,
          task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
          task_title VARCHAR(200) NOT NULL,
          action VARCHAR(50) NOT NULL,
          details TEXT NOT NULL DEFAULT '',
          event_id VARCHAR(64) UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      // Idempotent column migration for existing volumes created in Stages 1-3.
      await client.query(`
        ALTER TABLE task_activities
        ADD COLUMN IF NOT EXISTS event_id VARCHAR(64) UNIQUE;
      `);

      schemaInitialized = true;
    } finally {
      // Always release the client back to the pool, even if an error occurred,
      // otherwise the pool will leak connections and eventually stall.
      client.release();
    }
  }

  async function ensureReady() {
    if (!schemaInitialized) {
      await initSchema();
    }
  }

  /**
   * Executes a multi-statement database transaction.
   * Why transactions matter:
   *   Creating a task and writing its activity log must succeed or fail together
   *   (Atomicity in ACID). Without a transaction, a crash between the two writes
   *   would leave a task without an audit record.
   */
  async function withTransaction(workFn) {
    await ensureReady();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await workFn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('[DB] Rollback failed:', rollbackErr.message);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async function query(text, params = []) {
    await ensureReady();
    return pool.query(text, params);
  }

  async function checkHealth() {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch (err) {
      schemaInitialized = false;
      return { ok: false, error: err.message };
    }
  }

  async function close() {
    await pool.end();
  }

  return {
    initSchema,
    ensureReady,
    withTransaction,
    query,
    checkHealth,
    close
  };
}

