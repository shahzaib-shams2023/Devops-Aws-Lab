# TaskFlow Learning Lab — Stage Progress Tracker

Use this checklist to move through the lab one working stage at a time. Never rush to the next stage until the current stage runs cleanly and you can explain *why* each piece exists.

---

## Stage Roadmap

- [x] **Stage 1: Basic TaskFlow Application with PostgreSQL** *(Completed)*
  - [x] Inspect local Windows environment & identify missing tools
  - [x] Create project structure, `.env.example`, `.gitignore`, `README.md`, and `doc.md` (Parts 1 & 2)
  - [x] Build Node.js + Express backend with PostgreSQL schema, task CRUD, activity history, `/health`, and unit tests
  - [x] Build lightweight React + Vite frontend
  - [x] Start local PostgreSQL (`taskflow-postgres`), run TaskFlow end-to-end, and verify all CRUD + activity flows
  - **What to learn before Stage 2:** Request/response lifecycle across 3 tiers, why PostgreSQL is the durable source of truth, connection pooling, parameterized SQL, and `/health` readiness checks.

- [x] **Stage 2: Dockerize Frontend & Backend + Docker Compose** *(Completed)*
  - [x] Create `backend/Dockerfile`, `frontend/Dockerfile` (multi-stage with Nginx), `.dockerignore` files, and `frontend/nginx.conf`
  - [x] Create `docker-compose.yml` with bridge network (`taskflow-net`), named volume (`taskflow_pgdata`), health checks, and `depends_on`
  - [x] Add Part 3 (Docker & Reverse Proxy) to `doc.md` and update `README.md`
  - [x] Build & run stack with `docker compose up -d --build`, verify Nginx reverse proxy and volume persistence across restarts
  - **What to learn before Stage 3:** Image vs container, multi-stage builds, container DNS (`backend:4000`, `postgres:5432`), reverse proxy vs load balancer, and why `docker compose down -v` wipes data.

- [x] **Stage 3: Redis & Caching Strategies** *(Completed)*
  - [x] Add `redis:7.4.2-alpine` to `docker-compose.yml` and `redis@6.4.0` to `backend`
  - [x] Implement Cache-Aside, TTL, cache invalidation on writes, Stale-While-Revalidate (SWR), and Redis `NX EX` stampede lock
  - [x] Add unit tests and Part 6 (Redis & Caching) in `doc.md`
  - [x] Verify `MISS` -> `HIT-FRESH`, write invalidation, Redis TTL, and graceful fallback when Redis stops
  - **What to learn before Stage 4:** Cache-aside vs write-through, TTL vs invalidation, why SWR improves tail latency, how `SET NX EX` prevents stampedes, and why caches must tolerate outages.

- [x] **Stage 4: Apache Kafka & Event-Driven Architecture** *(Completed)*
  - [x] Add `apache/kafka:3.9.0` (KRaft mode, 3 partitions) to `docker-compose.yml` and `kafkajs@2.2.4`
  - [x] Publish `task.created`, `task.updated`, `task.completed`/`task.reopened`, and `task.deleted` events from `backend`
  - [x] Build decoupled `workers/kafka-consumer` service with idempotent `event_id` deduplication (`ON CONFLICT DO NOTHING`)
  - [x] Add unit tests and Part 7 (Kafka, Consumer Groups, Offsets, Idempotency, Outbox Pattern) in `doc.md`
  - [x] Verify live pub/sub and offline consumer catch-up from committed offset
  - **What to learn before Stage 5:** Topics vs partitions, consumer groups & offsets, at-least-once delivery + idempotency, and the Transactional Outbox Pattern.

- [ ] **Stage 5: SQS-Compatible Message Queues & Background Workers** *(Next Up)*
  - Free local SQS-compatible queue (ElasticMQ or LocalStack community), async notification worker, visibility timeout, retries, and dead-letter queue (DLQ).

- [ ] **Stage 6: Local Kubernetes Deployment (Kind / Minikube)**
  - Pods, Deployments, Services, ConfigMaps, Secrets, PVs/PVCs, StatefulSets, liveness/readiness probes, resource limits, and scaling.

- [ ] **Stage 7: Blue-Green Deployment in Kubernetes**
  - Running v1 (`BLUE`) and v2 (`GREEN`) simultaneously, smoke-testing Green, switching Service selector, instant rollback.

- [ ] **Stage 8: CI/CD (GitHub Actions), Terraform (Local), & Monitoring (Prometheus + Grafana)**
  - Automated CI checks, local Terraform exercise, `/metrics`, container stats, logs vs metrics vs traces.

- [ ] **Stage 9: Real-World AWS Three-Tier Production Architecture**
  - Complete AWS architecture mapping (Route 53, CloudFront, S3, ALB, ECS Fargate, RDS, ElastiCache, MSK, SQS, IAM, Secrets Manager, CloudWatch), interview prep (50+ Q&As), and hands-on failure exercises.

