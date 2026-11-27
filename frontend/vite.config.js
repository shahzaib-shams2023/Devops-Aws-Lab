/**
 * Vite Dev Server Configuration (Tier 1 Presentation Layer)
 * -----------------------------------------------------------------------------
 * Real-world concept:
 *   During local development, Vite serves React on port 5173 while Express
 *   listens on port 4000. The `proxy` rule below mimics a reverse proxy:
 *   requests to `/api/*` and `/health` are forwarded to the backend so the
 *   browser only ever talks to one origin.
 *
 *   In Stage 2 (Docker), Nginx replaces this Vite dev proxy in production mode.
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/health': 'http://localhost:4000'
    }
  }
});

