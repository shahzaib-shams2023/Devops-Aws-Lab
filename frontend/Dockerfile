# ==============================================================================
# TaskFlow Frontend Dockerfile (Multi-Stage Build: Node Builder -> Nginx Server)
# ==============================================================================
# Why use a Multi-Stage Build?
#   Building React/Vite requires Node.js, npm, and devDependencies (~200+ MB),
#   but serving the compiled HTML/JS/CSS only needs Nginx (~45 MB)!
#   Stage 1 compiles the static files and Stage 2 copies ONLY `dist/` into a
#   tiny Nginx image, discarding Node.js and source code from the final image.
# ==============================================================================

# --- Stage 1: Build static React bundle ---
FROM node:22.14.0-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.js ./
COPY src ./src

# Outputs optimized static assets to `/app/dist`
RUN npm run build

# --- Stage 2: Serve static bundle + reverse proxy with Nginx ---
FROM nginx:1.27.4-alpine

# Remove default Nginx site config and install our reverse proxy config
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy only the compiled static assets from Stage 1 (`builder`)
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/nginx-health >/dev/null || exit 1

