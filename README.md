# TaskFlow — Local DevOps & AWS Learning Lab

**TaskFlow** is a deliberately simple task management application built progressively across 9 stages to teach real-world DevOps, containerization, caching, event streaming, message queues, Kubernetes, CI/CD, monitoring, and AWS architecture — **100% locally and for \$0**.

> **Primary Learning Guide:** Start with [doc.md](doc.md) and track your stage-by-stage checklist in [PROGRESS.md](PROGRESS.md).

---

## Prerequisites (Windows 10/11 + PowerShell)

All tools below are **free and open-source** (or free for personal/learning use).

### Already Checked on This Machine
- **Git** (`git`) — installed
- **Node.js & npm** (`node`, `npm`) — installed
- **WSL 2** (`wsl`) — installed

### Tools Needed Across the Lab (Install via `winget` in PowerShell)

1. **Docker Desktop** *(Needed starting late Stage 1 / Stage 2 — also lets you run PostgreSQL cleanly without installing a separate Windows database server)*:
   ```powershell
   winget install Docker.DockerDesktop
   ```
   After installation, launch **Docker Desktop**, ensure **Use the WSL 2 based engine** is enabled in Settings, and wait until `docker info` succeeds in PowerShell.

2. **Optional Native PostgreSQL** *(Only needed if you want to run PostgreSQL directly on Windows in Stage 1 instead of inside a Docker container)*:
   ```powershell
   winget install PostgreSQL.PostgreSQL.16
   ```

3. **Kubernetes Tools** *(Needed in Stage 6–7)*:
   ```powershell
   winget install Kubernetes.kubectl
   winget install Kubernetes.kind
   winget install Helm.Helm
   ```

4. **Infrastructure as Code** *(Needed in Stage 8)*:
   ```powershell
   winget install Hashicorp.Terraform
   ```

---

## Quick Start (Stage 2 — Full Docker Compose Stack, One Command)

If you ran the standalone `taskflow-postgres` container during Stage 1, remove it first so Compose can manage PostgreSQL with its named volume:
```powershell
docker rm -f taskflow-postgres 2>$null
```

1. **Copy environment variables** (if not done already):
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Build and start the entire 3-tier stack (`frontend`, `backend`, `postgres`):**
   ```powershell
   docker compose up -d --build
   ```
3. **Open TaskFlow:**
   - **Frontend UI (via Nginx reverse proxy):** `http://localhost:3000`
   - **Direct Backend Health Check:** `http://localhost:4000/health`
   - **Proxied Health Check (through Nginx):** `http://localhost:3000/health`
4. **Check container health & logs:**
   ```powershell
   docker compose ps
   docker compose logs -f backend
   ```
5. **Run backend tests:**
   ```powershell
   cd backend; npm test
   ```
6. **Stop containers (keeping database data):**
   ```powershell
   docker compose down
   ```

---

## Stage 1 (Manual Local Node.js + PostgreSQL Reference)

1. **Copy environment variables:**
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Start PostgreSQL** (either native Windows PostgreSQL or a single local Docker PostgreSQL container):
   ```powershell
   docker run -d --name taskflow-postgres -e POSTGRES_DB=taskflow -e POSTGRES_USER=taskflow_user -e POSTGRES_PASSWORD=taskflow_dev_password -p 5432:5432 postgres:16.8-alpine
   ```
3. **Install dependencies & start Backend + Frontend** (in two PowerShell terminals):
   ```powershell
   # Terminal 1 — Backend API (http://localhost:4000)
   cd backend
   npm install
   npm run dev

   # Terminal 2 — Frontend UI (http://localhost:5173)
   cd frontend
   npm install
   npm run dev
   ```
4. **Verify health & run tests:**
   ```powershell
   Invoke-RestMethod http://localhost:4000/health
   cd backend; npm test
   ```

