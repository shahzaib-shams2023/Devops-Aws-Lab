# TaskFlow DevOps & AWS Learning Guide (`doc.md`)

Welcome to your practical DevOps, Kubernetes, Caching, Event Streaming, and AWS Architecture handbook. We build this document alongside the code so every concept maps directly to files you can run, break, and inspect on your Windows machine.

---

## Part 1: Getting Started

### 1.1 Project Overview
**TaskFlow** is a minimal task manager (create, list, edit, complete, delete tasks, plus an activity history log). The UI is intentionally plain so 100% of your focus stays on backend engineering, infrastructure, reliability, and cloud architecture.

### 1.2 Local Environment & Prerequisites (Windows / PowerShell)
Every tool in this lab is **free** and runs **locally**:

| Tool | Purpose in This Lab | Free Install Command (PowerShell `winget`) |
| :--- | :--- | :--- |
| **Git** | Version control | `winget install Git.Git` |
| **Node.js (LTS/Current)** | Runs the Express API and React build tools | `winget install OpenJS.NodeJS.LTS` |
| **Docker Desktop (WSL 2)** | Runs containers (Postgres, Redis, Kafka, Nginx, etc.) | `winget install Docker.DockerDesktop` |
| **kubectl** | Command-line tool to talk to Kubernetes clusters | `winget install Kubernetes.kubectl` |
| **Kind** | Runs a multi-node Kubernetes cluster inside Docker | `winget install Kubernetes.kind` |
| **Helm** | Package manager for Kubernetes manifests | `winget install Helm.Helm` |
| **Terraform** | Infrastructure as Code (IaC) CLI | `winget install Hashicorp.Terraform` |

> **Windows Tip:** Always keep your project inside a fast local drive (like `E:\work\...` or inside WSL2's Linux filesystem if doing heavy Docker builds) and use **PowerShell** or **Windows Terminal** with Docker Desktop's **WSL 2 backend** enabled.

### 1.3 Environment Setup
1. Copy the template environment file (never commit `.env` to Git):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Why `.env` exists: Configuration (ports, database passwords, feature flags) changes between your laptop, staging, and production, while code stays the same. Separating config from code is Principle III of the **Twelve-Factor App**.

### 1.4 How to Run & Stop (Stage 1)
1. **Start PostgreSQL** (fastest clean method once Docker Desktop is installed):
   ```powershell
   docker run -d --name taskflow-postgres `
     -e POSTGRES_DB=taskflow `
     -e POSTGRES_USER=taskflow_user `
     -e POSTGRES_PASSWORD=taskflow_dev_password `
     -p 5432:5432 `
     postgres:16.8-alpine
   ```
   *(If you prefer not to use Docker yet, install PostgreSQL 16 natively on Windows and create a database named `taskflow` with user `taskflow_user` and password `taskflow_dev_password`.)*
2. **Start the Backend API** (`http://localhost:4000`):
   ```powershell
   cd backend
   npm install
   npm run dev
   ```
3. **Start the Frontend UI** (`http://localhost:5173`):
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
4. **Stop everything**:
   - Press `Ctrl + C` in the Backend and Frontend terminals.
   - Stop the Postgres container without losing data: `docker stop taskflow-postgres` (start it again later with `docker start taskflow-postgres`).

### 1.5 Stage 1 Troubleshooting
- **`'docker' is not recognized` or `docker-credential-desktop: executable file not found in %PATH%`:**
  Docker Desktop installs `docker.exe` and `docker-credential-desktop.exe` in `C:\Program Files\Docker\Docker\resources\bin`. If your terminal was open before installing Docker Desktop—or the installer didn't update your User `PATH`—add it to your User `PATH` in PowerShell, then **open a new terminal**:
  ```powershell
  $dockerBin = "C:\Program Files\Docker\Docker\resources\bin"
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($userPath -notlike "*$dockerBin*") {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$dockerBin", "User")
  }
  $env:Path = "$dockerBin;$env:Path"
  ```
  *(Note: In Command Prompt `cmd.exe`, omit PowerShell's `` ` `` line-continuation character and run `docker run ...` on one line.)*
- **`ECONNREFUSED 127.0.0.1:5432`:** PostgreSQL is not running or is listening on a different port. Check `docker ps` or Windows Services (`services.msc`). Note that TaskFlow's backend stays alive and reports `"database": "disconnected"` on `/health` instead of crashing immediately—this teaches **graceful degradation**.
- **Port 4000 or 5173 already in use:** Change `PORT` in `.env` or find what is holding the port:
  ```powershell
  Get-NetTCPConnection -LocalPort 4000 | Select-Object OwningProcess
  ```

---

## Part 2: Application Architecture (Stage 1 Baseline)

### 2.1 Three-Tier Architecture
Real-world web applications separate responsibilities into three logical layers so each layer can be scaled, secured, and replaced independently:

1. **Tier 1 — Presentation Layer (`frontend/`)**
   - **What a frontend server does:** Delivers HTML, CSS, and JavaScript to the user's browser. During development, Vite (`localhost:5173`) serves React files and forwards `/api/*` calls to the backend via a dev proxy. In production (Stage 2+), **Nginx** serves static built files (`dist/`) and acts as a **reverse proxy**.
   - **What a reverse proxy does:** Sits in front of backend servers, receives client requests, and forwards them internally. Clients never talk directly to internal backend ports or database hosts.
   - **What Nginx does:** A fast, lightweight web server and reverse proxy that serves static assets, terminates HTTPS/TLS, compresses responses, and distributes requests.
   - **What a load balancer does:** Spreads incoming requests across multiple healthy backend instances (e.g., 3 copies of the TaskFlow API) and stops sending traffic to crashed instances using health checks.
   - **How requests reach the backend:** Browser → (`http://localhost:5173/api/tasks`) → Vite Dev Proxy (or Nginx in Stage 2) → Express Backend (`http://localhost:4000/api/tasks`).

2. **Tier 2 — Application Layer (`backend/`)**
   - Handles HTTP routing, input validation, business rules (e.g., ensuring a task title isn't blank), database queries, error handling, and (in later stages) Redis caching, Kafka events, and SQS jobs.
   - **Stateless design:** The Express server stores *zero* task data in memory (`let tasks = []` would vanish on restart and break horizontal scaling). All permanent state lives in Tier 3.

3. **Tier 3 — Data Layer (PostgreSQL in Stage 1)**
   - **Database (PostgreSQL):** Permanent, structured, ACID-compliant source of truth (`tasks` and `task_activities` tables).
   - **Cache (Redis — Stage 3):** Ultra-fast temporary in-memory key-value store to reduce read load on PostgreSQL.
   - **Event Stream (Kafka — Stage 4):** Durable, ordered, replayable log of facts ("task.created") consumed independently by multiple services.
   - **Message Queue (SQS — Stage 5):** Point-to-point work queue for asynchronous background jobs ("send notification email") deleted once processed.

### 2.2 Request Flow Diagram (Stage 4: Reverse Proxy + Redis + Kafka Event Stream)

```mermaid
flowchart LR
    Browser["Browser"] -->|"HTTP :3000"| Nginx["Nginx Reverse Proxy\n(taskflow-frontend :80)"]
    Nginx -->|"proxy_pass http://backend:4000"| API["Express API\n(taskflow-backend :4000)"]
    API -->|"1. Cache-Aside + SWR"| Redis[("Redis\n(taskflow-redis :6379)")]
    API -->|"2. Task CRUD"| DB[("PostgreSQL\n(taskflow-postgres :5432)")]
    API -->|"3. Publish task.* events"| Kafka["Apache Kafka KRaft\n(taskflow-kafka :9092)\nTopic: taskflow.events"]
    Kafka -->|"4. Consume (group: taskflow-activity-group)"| Consumer["Kafka Consumer Worker\n(taskflow-kafka-consumer)"]
    Consumer -->|"5. Idempotent INSERT task_activities"| DB
```

*(In Stage 5, we will add the SQS-compatible message queue and notification worker.)*

### 2.3 Database Communication & Resilience
- **Connection Pool (`pg.Pool`):** Opening a brand-new TCP + TLS + PostgreSQL handshake for every HTTP request takes milliseconds and exhausts database memory under load. A pool keeps a small set of reusable connections open (e.g., max 10).
- **Parameterized Queries (`$1, $2`):** Never concatenate user input into SQL strings (`"SELECT * FROM tasks WHERE id = " + id`). Parameterized queries let PostgreSQL separate SQL code from data, preventing **SQL Injection**.
- **Transactions (`BEGIN` / `COMMIT` / `ROLLBACK`):** When creating or updating a task in Stage 1, we write to `tasks` AND record an entry in `task_activities` inside one transaction so we never end up with a task saved without its audit trail.

---

## Part 3: Docker (Stage 2)

### 3.1 Docker Fundamentals
- **What a container actually is:** A container is **not** a full Virtual Machine. A VM boots its own guest OS kernel and consumes gigabytes of RAM. A container is an isolated Linux process running directly on the host Linux kernel (provided on Windows via **WSL 2**), isolated using kernel **namespaces** (its own process tree, filesystem view, and network interface) and constrained by **cgroups** (CPU and memory limits).
- **Image vs. Container:**
  - **Docker Image:** A read-only, layered filesystem template containing your code, runtime (Node.js or Nginx), and libraries (like a class in OOP or a blueprint).
  - **Docker Container:** A running instance created from an image with a thin writable filesystem layer on top (like an object instance). You can run 3 containers from 1 image.

### 3.2 How Our Dockerfiles Work
- **Backend ([backend/Dockerfile](backend/Dockerfile)):**
  - Starts from pinned `node:22.14.0-alpine` (never unpredictable `latest`).
  - Copies `package.json` + `package-lock.json` and runs `npm ci --omit=dev` **before** copying `src/`. This leverages **Docker layer caching**: editing JavaScript code won't force Docker to re-download npm packages.
  - Switches to non-root `USER node` for security.
  - Defines a `HEALTHCHECK` that hits `http://127.0.0.1:4000/health`.
- **Frontend ([frontend/Dockerfile](frontend/Dockerfile)) — Multi-Stage Build:**
  - **Stage 1 (`builder`):** Uses Node.js to run `npm run build` and compile React into static `dist/` files.
  - **Stage 2 (`nginx:1.27.4-alpine`):** Copies **only** `/app/dist` and [frontend/nginx.conf](frontend/nginx.conf) into a tiny Nginx container, leaving Node.js and source files out of the final image.
- **`.dockerignore`:** Prevents sending host `node_modules` or `.env` secrets into the Docker build context.

### 3.3 Networks, Volumes, Environment Variables & Compose
- **Docker Compose ([docker-compose.yml](docker-compose.yml)):** Starts `postgres`, `backend`, and `frontend` together with `docker compose up -d --build`, honoring `depends_on` with `condition: service_healthy`.
- **Container Networking (`taskflow-net`):**
  - Inside a container, `localhost` refers to *that container itself*, not your Windows machine or another container.
  - Because `frontend`, `backend`, and `postgres` share the custom bridge network `taskflow-net`, Docker's embedded DNS resolves service names automatically: Nginx calls `http://backend:4000`, and Express connects to `PGHOST=postgres`.
- **Persistent Volumes (`taskflow_pgdata`):**
  - Container filesystems are ephemeral—if a container is deleted, files written inside its writable layer disappear.
  - Mounting `taskflow_pgdata:/var/lib/postgresql/data` stores PostgreSQL table files on a Docker-managed volume outside the container lifecycle.
- **Environment Variables:**
  - `docker-compose.yml` reads `.env` for `${PGDATABASE}`, `${PGUSER}`, `${PGPASSWORD}`, and `${FRONTEND_PORT}`, while overriding `PGHOST: postgres` for container-to-container networking.

### 3.4 Essential Docker Commands & Debugging

| Command | What It Does |
| :--- | :--- |
| `docker compose up -d --build` | Builds images and starts all services in detached (background) mode |
| `docker ps` | Lists currently running containers, their ports, and `(healthy)` status |
| `docker images` | Lists local Docker images and their sizes |
| `docker logs taskflow-backend` | Prints stdout/stderr logs from the backend container (add `-f` to follow live) |
| `docker exec -it taskflow-postgres psql -U taskflow_user -d taskflow` | Opens an interactive PostgreSQL shell inside the running DB container |
| `docker restart taskflow-backend` | Restarts a single container without affecting Postgres or Nginx |
| `docker compose down` | Stops and removes containers & network, **while keeping `taskflow_pgdata` intact** |
| `docker compose down -v` | Stops containers AND **deletes named volumes (`taskflow_pgdata`) — permanently erasing all database rows!** |

> **Warning on `docker compose down -v`:** Always think twice before adding `-v`. In production or local testing, `-v` wipes PostgreSQL's data directory so the next `up` starts with an empty database.

---

## Part 6: Redis and Caching (Stage 3)

### 6.1 Redis Fundamentals & Why Use Redis Instead of PostgreSQL
- **What Redis is:** An ultra-fast in-memory key-value data store (RAM instead of disk). Common data structures include **Strings** (used here for JSON task lists and lock tokens), **Hashes**, **Lists**, **Sets**, and **Sorted Sets**.
- **When to use Redis vs. PostgreSQL:**
  - Use **PostgreSQL** for durable, relational, ACID-compliant data where losing a row is unacceptable.
  - Use **Redis** for hot read caches, session tokens, rate-limit counters, and short-lived distributed locks where sub-millisecond speed matters.
- **Why caching can cause incorrect/stale data:** The moment a task is updated in PostgreSQL, any copy sitting in Redis is out of date until it is **invalidated** or its **TTL expires**.

### 6.2 Caching Patterns Implemented in TaskFlow ([taskCache.js](backend/src/services/taskCache.js))
1. **Cache-Aside (Lazy Loading):**
   - `GET /api/tasks` checks Redis (`tasks:list:v1`) first.
   - **Cache Hit:** Data exists in Redis → returned without touching PostgreSQL.
   - **Cache Miss:** Data is absent or expired → fetched from PostgreSQL, stored in Redis with `EX` TTL, and returned.
2. **TTL (Time To Live) & Expiration:**
   - Every cached key has a hard expiration (`CACHE_TTL_SECONDS=30`). Even if an invalidation ever fails, stale data automatically disappears after 30 seconds.
3. **Cache Invalidation:**
   - On `POST`, `PUT`, `PATCH`, or `DELETE`, TaskFlow deletes `tasks:list:v1` **after** the PostgreSQL transaction commits so the next read fetches fresh data.
4. **Stale-While-Revalidate (SWR):**
   - **0s – 10s (`CACHE_FRESH_SECONDS`):** `X-Cache: HIT-FRESH` — served directly from Redis.
   - **10s – 30s:** `X-Cache: HIT-STALE` — stale data is returned *immediately* to the user (zero DB wait), while the backend triggers an asynchronous background refresh.
   - **30s+:** Hard TTL expired → `X-Cache: MISS` — synchronous PostgreSQL query.
5. **Cache Stampede & Distributed Lock:**
   - If 100 requests arrive simultaneously when the cache expires/goes stale, all 100 could hit PostgreSQL at once (a **cache stampede** / thundering herd).
   - TaskFlow uses `SET lock:tasks:list:v1 <uuid> NX EX 5` (`NX` = only if not exists, `EX 5` = auto-expire in 5s so a crashed worker never deadlocks). Only the single winner refreshes PostgreSQL.
6. **Resilience when Redis is down:**
   - If you run `docker stop taskflow-redis`, TaskFlow logs a warning, returns `X-Cache: BYPASS-REDIS-DOWN`, and serves tasks directly from PostgreSQL without returning 500 errors.

---

## Part 7: Kafka and Event-Driven Architecture (Stage 4)

### 7.1 Core Kafka Concepts
- **What Kafka is:** A distributed, durable **event streaming log** (append-only commit log on disk). Unlike a traditional HTTP call where the caller waits for the receiver to be online right now, Kafka stores events durably so consumers can read them at their own pace—or replay them later.
- **Broker:** A Kafka server (`taskflow-kafka`) that receives, stores, and serves event records. (We run Kafka in **KRaft mode**, which removes the older Zookeeper dependency.)
- **Topic:** A named stream of related events (`taskflow.events`).
- **Partition:** Topics are split into ordered shards (`KAFKA_NUM_PARTITIONS=3`). TaskFlow sends `key: String(taskId)` so all events for the same task land in the **same partition** in strict chronological order.
- **Producer:** The application publishing events (`taskflow-backend` emitting `task.created`, `task.updated`, `task.completed`, `task.deleted`).
- **Consumer & Consumer Group:** A service reading from a topic (`taskflow-kafka-consumer` in group `taskflow-activity-group`). Within one consumer group, Kafka assigns each partition to one consumer instance so work scales horizontally; *different* consumer groups each receive their own independent copy of every event!
- **Offset:** A sequential integer (`0, 1, 2, ...`) tracking the consumer group's position in each partition.
- **What happens when a consumer goes offline:** Events stay safely in Kafka. When `taskflow-kafka-consumer` restarts, it resumes from its last committed **offset** and catches up automatically!

### 7.2 Why Event-Driven Architecture & Idempotency Matter
- **Kafka vs. HTTP:** An HTTP call is tightly coupled (if the audit service is down, the request fails or blocks). With Kafka, `taskflow-backend` publishes `task.created` and responds to the user immediately; analytics, audit logs, and search indexers react independently.
- **Idempotency (`event_id`):** Networks and consumer crashes can cause **at-least-once** delivery (the same message delivered twice). In [processor.js](workers/kafka-consumer/src/processor.js), we store `event_id` with a `UNIQUE` constraint and `ON CONFLICT (event_id) DO NOTHING` so duplicate deliveries never create duplicate activity rows.

### 7.3 Learning Exercise: The Transactional Outbox Pattern
In our simple setup, `backend` writes to PostgreSQL and then calls `kafkaProducer.publishTaskEvent()`. What if PostgreSQL commits, and **1 millisecond later** the backend container crashes before sending to Kafka?
- **The Transactional Outbox Pattern** solves this in production:
  1. Inside the **same PostgreSQL transaction** as `INSERT INTO tasks`, the backend also inserts the event into an `outbox` table.
  2. A separate relay process (or Debezium CDC) reads unpublished rows from `outbox`, publishes them to Kafka, and marks them sent.
  3. Because both writes share one ACID transaction, the event can never be lost!

---

> *Upcoming sections (Parts 4, 5, 8–12) will be added progressively as we complete Stages 5 through 9: SQS Queues, AWS Fundamentals, Kubernetes, Blue-Green Deployments, CI/CD & Terraform, Production AWS Architecture, 50+ Interview Questions, and Hands-On Break-Fix Exercises.*

