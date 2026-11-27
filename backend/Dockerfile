# ==============================================================================
# TaskFlow Backend Dockerfile (Tier 2: Application Layer)
# ==============================================================================
# What a Dockerfile does:
#   A Dockerfile is a step-by-step recipe for building an immutable Docker IMAGE.
#   Each instruction (FROM, COPY, RUN) creates a cached read-only layer.
#
# Pinning versions:
#   We pin `node:22.14.0-alpine` instead of `node:latest` so builds remain
#   predictable months from now. Alpine Linux keeps the image small (~130 MB).
# ==============================================================================

FROM node:22.14.0-alpine

# Create and switch to the application directory inside the container image.
WORKDIR /app

# Copy package manifests FIRST before copying `src/`.
# Why layer ordering matters:
#   Docker caches each layer. If only `src/app.js` changes, Docker reuses the
#   cached `npm ci` layer instead of re-downloading npm packages every build.
COPY package.json package-lock.json ./

# Install production dependencies deterministically (`npm ci` respects lockfile
# exact versions and skips devDependencies if any are added later).
RUN npm ci --omit=dev

# Copy application source code into the image.
COPY src ./src

# Security best practice: run the Node.js process as the non-root `node` user
# (built into official Node images) instead of `root`.
USER node

# Document the port Express listens on inside the container.
# Note: EXPOSE is metadata; `docker-compose.yml` controls actual port publishing.
EXPOSE 4000

# Container-level Health Check:
#   Docker runs this command periodically to verify the API is not just running
#   as a PID, but actually answering HTTP requests and connected to PostgreSQL.
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Start the Express server (exec form `["node", ...]` ensures Node is PID 1 and
# receives SIGTERM directly for graceful shutdown when `docker stop` runs).
CMD ["node", "src/server.js"]

