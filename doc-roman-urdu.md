# TaskFlow DevOps aur AWS Seekhne ki Guide

Ye practical guide tumhein DevOps, Kubernetes, Caching, Event Streaming aur AWS Architecture samjhane ke liye hai. Hum is guide ko code ke saath banayenge, taake har concept ka link project ki un files se ho jinhein tum apne Windows computer par chala, test aur inspect kar sako.

---

## Part 1: Shuruat Kaise Karni Hai

### 1.1 Project Ka Overview

**TaskFlow** ek simple task manager app hai. Is mein tum tasks create, list, edit, complete aur delete kar sakte ho. Is ke saath activity history bhi save hoti hai.

Is app ka design jaan boojh kar simple rakha gaya hai, taake tumhara poora focus backend development, infrastructure, reliability aur cloud architecture seekhne par rahe.

### 1.2 Local Environment Aur Zaroori Tools (Windows / PowerShell)

Is lab mein use hone wale tamam tools **free** hain aur tumhare apne computer par chalenge:

| Tool | Is Project Mein Kaam | Free Install Command (PowerShell `winget`) |
| :--- | :--- | :--- |
| **Git** | Code ki version history manage karna | `winget install Git.Git` |
| **Node.js (LTS/Current)** | Express API aur React build tools chalana | `winget install OpenJS.NodeJS.LTS` |
| **Docker Desktop (WSL 2)** | Containers chalana (Postgres, Redis, Kafka, Nginx waghera) | `winget install Docker.DockerDesktop` |
| **kubectl** | Kubernetes cluster se command line ke zariye baat karna | `winget install Kubernetes.kubectl` |
| **Kind** | Docker ke andar multi-node Kubernetes cluster chalana | `winget install Kubernetes.kind` |
| **Helm** | Kubernetes ki configuration files (manifests) manage/install karna | `winget install Helm.Helm` |
| **Terraform** | Code ke zariye infrastructure banana aur manage karna (IaC) | `winget install Hashicorp.Terraform` |

> **Windows Tip:** Project ko hamesha kisi fast local drive mein rakho, jaise `E:\work\...`. Agar Docker ki heavy builds karni hain to WSL2 ke Linux filesystem mein project rakhna bhi acha rahega. PowerShell ya Windows Terminal use karo aur Docker Desktop mein **WSL 2 backend** enabled rakho.

### 1.3 Environment Setup

1. Environment ki sample file copy karke `.env` banao. `.env` ko kabhi Git mein commit mat karna:
   ```powershell
   Copy-Item .env.example .env
   ```
2. `.env` kyun hoti hai? Is mein configuration hoti hai, jaise ports, database passwords aur feature flags. Laptop, staging aur production mein ye settings badal sakti hain, lekin code same reh sakta hai. Configuration ko code se alag rakhna **Twelve-Factor App** ka Principle III hai.

### 1.4 Project Ko Run Aur Stop Kaise Karna Hai (Stage 1)

1. **PostgreSQL start karo** (Docker Desktop install hone ke baad ye sab se seedha tareeqa hai):
   ```powershell
   docker run -d --name taskflow-postgres `
     -e POSTGRES_DB=taskflow `
     -e POSTGRES_USER=taskflow_user `
     -e POSTGRES_PASSWORD=taskflow_dev_password `
     -p 5432:5432 `
     postgres:16.8-alpine
   ```
   *(Agar abhi Docker use nahi karna chahte to Windows par PostgreSQL 16 direct install kar lo. Phir `taskflow` naam ka database banao aur user `taskflow_user` aur password `taskflow_dev_password` rakho.)*

2. **Backend API start karo** (`http://localhost:4000`):
   ```powershell
   cd backend
   npm install
   npm run dev
   ```

3. **Frontend UI start karo** (`http://localhost:5173`):
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

4. **Sab kuch stop karna ho:**
   - Backend aur Frontend ke terminals mein `Ctrl + C` press karo.
   - Data delete kiye baghair Postgres container stop karne ke liye `docker stop taskflow-postgres` chalao. Baad mein dobara start karne ke liye `docker start taskflow-postgres` chala sakte ho.

### 1.5 Stage 1 Ke Common Errors Aur Unka Hal

- **`'docker' is not recognized` ya `docker-credential-desktop: executable file not found in %PATH%`:**

  Docker Desktop, `docker.exe` aur `docker-credential-desktop.exe` ko `C:\Program Files\Docker\Docker\resources\bin` mein install karta hai. Agar Docker install karne se pehle terminal khula hua tha, ya installer ne User `PATH` update nahi kiya, to PowerShell mein ye path apne User `PATH` mein add karo. Is ke baad **naya terminal kholo**:
  ```powershell
  $dockerBin = "C:\Program Files\Docker\Docker\resources\bin"
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($userPath -notlike "*$dockerBin*") {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$dockerBin", "User")
  }
  $env:Path = "$dockerBin;$env:Path"
  ```
  *(Note: Agar Command Prompt `cmd.exe` use kar rahe ho to PowerShell wala `` ` `` line-continuation character use mat karo. `docker run ...` command ek hi line mein chalao.)*

- **`ECONNREFUSED 127.0.0.1:5432`:** Is ka matlab PostgreSQL run nahi ho raha ya kisi doosre port par chal raha hai. `docker ps` ya Windows Services (`services.msc`) check karo. TaskFlow ka backend foran crash hone ke bajaye chalta rehta hai aur `/health` par `"database": "disconnected"` report karta hai. Is se **graceful degradation** seekhne ko milti hai: yani kisi dependency ke fail hone par poora system foran band nahi hota.

- **Port 4000 ya 5173 pehle se use ho raha ho:** `.env` mein `PORT` change karo, ya check karo ke ye port kis process ne use kiya hua hai:
  ```powershell
  Get-NetTCPConnection -LocalPort 4000 | Select-Object OwningProcess
  ```

---

## Part 2: Application Ki Architecture (Stage 1 Ki Basic Architecture)

### 2.1 Three-Tier Architecture

Real-world web applications apne kaam ko 3 alag layers mein divide karti hain. Is ka faida ye hota hai ke har layer ko alag scale, secure ya replace kiya ja sakta hai.

1. **Tier 1 — Presentation Layer (`frontend/`)**
   - **Frontend server kya karta hai:** Browser ko HTML, CSS aur JavaScript files deta hai. Development ke waqt Vite (`localhost:5173`) React files serve karta hai aur `/api/*` wali requests dev proxy ke zariye backend ko bhejta hai. Production mein (Stage 2 ke baad) **Nginx** built static files (`dist/`) serve karega aur **reverse proxy** ka kaam bhi karega.
   - **Reverse proxy kya karta hai:** Ye backend servers ke aage hota hai. User ki request receive karta hai aur usay andar backend server tak forward karta hai. User directly internal backend ports ya database hosts se connect nahi karta.
   - **Nginx kya karta hai:** Ye fast aur lightweight web server hai. Static files serve karta hai, HTTPS/TLS connection handle karta hai, responses compress karta hai aur requests ko aage distribute karta hai.
   - **Load balancer kya karta hai:** Aane wali requests ko multiple healthy backend instances mein divide karta hai. Misal ke taur par TaskFlow API ki 3 copies chal rahi hon. Health checks ke zariye ye crashed instance ko requests bhejna band kar deta hai.
   - **Request backend tak kaise pohanchti hai:** Browser → (`http://localhost:5173/api/tasks`) → Vite Dev Proxy (ya Stage 2 mein Nginx) → Express Backend (`http://localhost:4000/api/tasks`).

2. **Tier 2 — Application Layer (`backend/`)**
   - Ye HTTP routes handle karta hai, user input validate karta hai, business rules apply karta hai (misal ke taur par task ka title khaali na ho), database queries chalata hai aur errors handle karta hai. Aage ke stages mein isi layer mein Redis caching, Kafka events aur SQS jobs bhi add honge.
   - **Stateless design:** Express server tasks ka data apni memory mein save nahi karta. Agar hum `let tasks = []` use karein to server restart hote hi data khatam ho jayega aur multiple backend copies chalana mushkil ho jayega. Permanent data Tier 3 mein save hota hai.

3. **Tier 3 — Data Layer (Stage 1 mein PostgreSQL)**
   - **Database (PostgreSQL):** Permanent aur structured data save karta hai. Ye data ka asal aur trusted source hota hai (`tasks` aur `task_activities` tables).
   - **Cache (Redis — Stage 3):** RAM mein temporary key-value data store karta hai. Is se PostgreSQL par read requests ka load kam hota hai.
   - **Event Stream (Kafka — Stage 4):** Events ka permanent, order mein save hone wala aur dobara read kiya ja sakne wala record hota hai. Misal: `"task.created"`. Multiple services apni zaroorat ke mutabiq in events ko read kar sakti hain.
   - **Message Queue (SQS — Stage 5):** Background jobs ke liye queue hoti hai. Misal ke taur par notification email bhejna. Job process hone ke baad queue se delete ho jati hai.

### 2.2 Request Ka Flow (Stage 4: Reverse Proxy + Redis + Kafka Event Stream)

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

*(Stage 5 mein hum SQS-compatible message queue aur notification worker bhi add karenge.)*

### 2.3 Database Se Connection Aur System Ko Reliable Rakhna

- **Connection Pool (`pg.Pool`):** Har HTTP request par naya TCP + TLS + PostgreSQL connection banana kuch milliseconds leta hai aur zyada load par database ki memory bhi khatam kar sakta hai. Connection pool kuch connections pehle se open rakhta hai aur unhein dobara use karta hai. Misal ke taur par maximum 10 connections.
- **Parameterized Queries (`$1, $2`):** User ka input SQL string ke andar jor kar query kabhi mat banao (`"SELECT * FROM tasks WHERE id = " + id`). Parameterized queries mein PostgreSQL SQL code aur user ke data ko alag rakhta hai. Is se **SQL Injection** attack se bachao hota hai.
- **Transactions (`BEGIN` / `COMMIT` / `ROLLBACK`):** Stage 1 mein jab task create ya update hoga to hum `tasks` table mein data save karne ke saath `task_activities` mein uski history bhi ek hi transaction mein save karenge. Is se aisa nahi hoga ke task save ho jaye lekin uski activity history save na ho.

---

## Part 3: Docker (Stage 2)

### 3.1 Docker Ki Basic Samajh

- **Container asal mein kya hota hai:** Container poori Virtual Machine nahi hota. VM apna alag guest OS kernel start karti hai aur GBs mein RAM use kar sakti hai. Container ek isolated Linux process hota hai jo host ke Linux kernel par chalta hai. Windows par ye Linux kernel **WSL 2** provide karta hai. Kernel ke **namespaces** container ko apna process tree, filesystem view aur network interface dete hain. **cgroups** CPU aur memory ki limits control karte hain.

- **Image aur Container mein farq:**
  - **Docker Image:** Read-only template hota hai jis mein tumhara code, runtime (Node.js ya Nginx) aur libraries hoti hain. Isay OOP ki class ya blueprint samajh lo.
  - **Docker Container:** Image se chalne wali actual running instance hoti hai, jis ke upar ek chhoti writable filesystem layer hoti hai. Isay OOP ke object ki tarah samajh lo. Ek image se 3 containers chala sakte ho.

### 3.2 Hamari Dockerfiles Kaise Kaam Karti Hain

- **Backend ([backend/Dockerfile](backend/Dockerfile)):**
  - Fixed version `node:22.14.0-alpine` se start hoti hai. Is tarah unpredictable `latest` version use nahi hota.
  - Pehle `package.json` aur `package-lock.json` copy hote hain aur `npm ci --omit=dev` run hota hai. Ye `src/` copy karne se pehle hota hai. Is se **Docker layer caching** ka faida milta hai: agar tum JavaScript code change karo to Docker ko npm packages dobara download nahi karne parte.
  - Security ke liye container ko root user ke bajaye `USER node` par chalaya jata hai.
  - `HEALTHCHECK` set hota hai jo `http://127.0.0.1:4000/health` ko check karta hai.

- **Frontend ([frontend/Dockerfile](frontend/Dockerfile)) — Multi-Stage Build:**
  - **Stage 1 (`builder`):** Node.js use hota hai. `npm run build` chalta hai aur React app ki static `dist/` files banti hain.
  - **Stage 2 (`nginx:1.27.4-alpine`):** Sirf `/app/dist` aur [frontend/nginx.conf](frontend/nginx.conf) ko chhote Nginx container mein copy kiya jata hai. Final image mein Node.js aur source files nahi rakhi jatin.
- **`.dockerignore`:** Ye tumhare computer ke `node_modules` aur `.env` secrets ko Docker build context mein bhejne se rokta hai.

### 3.3 Networks, Volumes, Environment Variables Aur Compose

- **Docker Compose ([docker-compose.yml](docker-compose.yml)):** `docker compose up -d --build` command ke zariye `postgres`, `backend` aur `frontend` ko ek saath start karta hai. `depends_on` mein `condition: service_healthy` ka matlab hai ke dependent service ko tab start kiya jaye jab doosri service healthy ho.
- **Container Networking (`taskflow-net`):**
  - Container ke andar `localhost` ka matlab wohi container hota hai. Is ka matlab tumhara Windows computer ya koi doosra container nahi hota.
  - `frontend`, `backend` aur `postgres` ek custom bridge network `taskflow-net` share karte hain. Docker ka built-in DNS service names ko automatically resolve karta hai. Is liye Nginx `http://backend:4000` par request bhejta hai aur Express `PGHOST=postgres` ke zariye database se connect karta hai.
- **Persistent Volumes (`taskflow_pgdata`):**
  - Container ka apna filesystem temporary hota hai. Agar container delete kar do to uski writable layer mein save ki hui files bhi delete ho jati hain.
  - `taskflow_pgdata:/var/lib/postgresql/data` mount karne se PostgreSQL ki table files Docker-managed volume mein save hoti hain. Ye volume container ke delete hone se delete nahi hota.
- **Environment Variables:**
  - `docker-compose.yml`, `.env` se `${PGDATABASE}`, `${PGUSER}`, `${PGPASSWORD}` aur `${FRONTEND_PORT}` read karta hai. Container-to-container networking ke liye `PGHOST: postgres` set karta hai.

### 3.4 Docker Ki Zaroori Commands Aur Debugging

| Command | Is Command Ka Kaam |
| :--- | :--- |
| `docker compose up -d --build` | Images build karta hai aur tamam services ko background mein start karta hai |
| `docker ps` | Abhi chalne wale containers, unke ports aur `(healthy)` status dikhata hai |
| `docker images` | Computer par mojood Docker images aur unka size dikhata hai |
| `docker logs taskflow-backend` | Backend container ke logs dikhata hai. Live logs dekhne ke liye `-f` add karo |
| `docker exec -it taskflow-postgres psql -U taskflow_user -d taskflow` | Running database container ke andar PostgreSQL ka interactive shell kholta hai |
| `docker restart taskflow-backend` | Sirf backend container restart karta hai. Postgres ya Nginx par asar nahi hota |
| `docker compose down` | Containers aur network stop karke remove karta hai, lekin `taskflow_pgdata` volume ka data safe rehta hai |
| `docker compose down -v` | Containers ke saath named volumes (`taskflow_pgdata`) bhi delete karta hai. Is se database ki tamam rows permanently delete ho jati hain |

> **`docker compose down -v` ke bare mein warning:** `-v` lagane se pehle hamesha socho. Production ya local testing mein `-v` PostgreSQL ka data folder delete kar deta hai. Agli baar `up` chalaoge to database bilkul khaali start hoga.

---

## Part 6: Redis Aur Caching (Stage 3)

### 6.1 Redis Kya Hai Aur PostgreSQL Ke Bajaye Redis Kab Use Karna Chahiye

- **Redis kya hai:** Redis bohot fast in-memory key-value data store hai. Yani data disk ke bajaye RAM mein rakhta hai. Is mein mukhtalif data structures hoti hain, jaise **Strings** (is project mein JSON task lists aur lock tokens ke liye), **Hashes**, **Lists**, **Sets** aur **Sorted Sets**.
- **Redis aur PostgreSQL kab use karna hai:**
  - **PostgreSQL** aise permanent aur relational data ke liye use karo jiska lose hona acceptable nahi. Ye ACID rules follow karta hai.
  - **Redis** frequently read hone wale data ki cache, session tokens, rate-limit counters aur thori dair ke distributed locks ke liye use karo, jahan bohot fast response zaroori ho.
- **Caching se purana ya ghalat data kyun mil sakta hai:** Jis waqt PostgreSQL mein koi task update hota hai, Redis mein us task ki saved copy purani ho jati hai. Jab tak us cache ko **invalidate** (delete/expire) na kiya jaye ya uska **TTL** khatam na ho, purana data mil sakta hai.

### 6.2 TaskFlow Mein Use Hone Wale Caching Patterns ([taskCache.js](backend/src/services/taskCache.js))

1. **Cache-Aside (Lazy Loading):**
   - `GET /api/tasks` sab se pehle Redis (`tasks:list:v1`) mein data check karta hai.
   - **Cache Hit:** Data Redis mein mojood hai, is liye PostgreSQL ko touch kiye baghair Redis se data return ho jata hai.
   - **Cache Miss:** Data Redis mein nahi hai ya expire ho chuka hai. Backend PostgreSQL se data leta hai, Redis mein `EX` TTL ke saath save karta hai aur user ko return kar deta hai.

2. **TTL (Time To Live) Aur Expiration:**
   - Har cached key ki expiry set hoti hai (`CACHE_TTL_SECONDS=30`). Agar kisi wajah se cache invalidation fail bhi ho jaye to purana data 30 seconds baad automatically expire ho jayega.

3. **Cache Invalidation:**
   - Jab `POST`, `PUT`, `PATCH` ya `DELETE` request aati hai to TaskFlow, PostgreSQL transaction commit hone **ke baad** `tasks:list:v1` cache delete karta hai. Is ke baad agli read request fresh data fetch karegi.

4. **Stale-While-Revalidate (SWR):**
   - **0 se 10 seconds (`CACHE_FRESH_SECONDS`):** `X-Cache: HIT-FRESH` — data seedha Redis se return hota hai.
   - **10 se 30 seconds:** `X-Cache: HIT-STALE` — purana data user ko foran return kar diya jata hai, database ka wait nahi karna parta. Isi waqt backend background mein naya data fetch karke cache refresh karta hai.
   - **30 seconds ya us se zyada:** Hard TTL expire ho chuka hota hai, is liye `X-Cache: MISS` hota hai aur PostgreSQL query foran chalti hai.

5. **Cache Stampede Aur Distributed Lock:**
   - Agar cache expire ya stale hone par ek hi waqt mein 100 requests aa jayein to mumkin hai ke tamam 100 requests PostgreSQL ko hit karein. Is problem ko **cache stampede** ya thundering herd kehte hain.
   - TaskFlow `SET lock:tasks:list:v1 <uuid> NX EX 5` use karta hai. `NX` ka matlab lock sirf tab banao jab pehle se mojood na ho. `EX 5` ka matlab lock 5 seconds baad automatically expire ho jayega. Agar worker crash bhi ho jaye to lock hamesha ke liye nahi phansega. Sirf ek worker PostgreSQL se data refresh karega.

6. **Agar Redis Band Ho Jaye To System Kaise Chalega:**
   - Agar tum `docker stop taskflow-redis` chalao to TaskFlow warning log karega, `X-Cache: BYPASS-REDIS-DOWN` return karega aur PostgreSQL se direct tasks serve karega. Is surat mein sirf Redis band hone ki wajah se API `500` error nahi degi.

---

## Part 7: Kafka Aur Event-Driven Architecture (Stage 4)

### 7.1 Kafka Ke Basic Concepts

- **Kafka kya hai:** Kafka ek distributed aur durable **event streaming log** hai. Yani events disk par save hote hain aur naye events log ke end mein add hote rehte hain. Normal HTTP request mein sender ko receiver ke usi waqt online hone ka wait karna parta hai. Kafka mein events save rehte hain, is liye consumers unhein apni speed se read kar sakte hain ya baad mein dobara replay kar sakte hain.
- **Broker:** Kafka server ko broker kehte hain (`taskflow-kafka`). Ye events receive, store aur serve karta hai. Hum Kafka ko **KRaft mode** mein chala rahe hain, jis mein purane Zookeeper ki zaroorat nahi hoti.
- **Topic:** Related events ko rakhne wali named stream. Is project mein topic `taskflow.events` hai.
- **Partition:** Topic ko multiple ordered parts mein divide kiya jata hai. Is project mein `KAFKA_NUM_PARTITIONS=3` hai. TaskFlow `key: String(taskId)` bhejta hai, taake ek hi task ke tamam events same partition mein jayein aur unka order maintain rahe.
- **Producer:** Application ka woh hissa jo events publish karta hai. Is project mein `taskflow-backend`, `task.created`, `task.updated`, `task.completed` aur `task.deleted` events bhejta hai.
- **Consumer Aur Consumer Group:** Consumer woh service hai jo topic se events read karti hai. Is project mein `taskflow-kafka-consumer`, `taskflow-activity-group` group mein events read karta hai. Ek consumer group ke andar Kafka har partition ek consumer instance ko assign karta hai, taake kaam multiple instances mein divide ho sake. Lekin alag consumer groups ko har event ki apni independent copy milti hai.
- **Offset:** Ek sequence number (`0, 1, 2, ...`) jo batata hai ke consumer group har partition mein kis event tak pohancha hai.
- **Agar Consumer Offline Ho Jaye To Kya Hoga:** Events Kafka mein safe rehte hain. Jab `taskflow-kafka-consumer` dobara start hoga to apne last committed **offset** se kaam continue karega aur pending events read kar lega.

### 7.2 Event-Driven Architecture Aur Idempotency Kyun Zaroori Hain

- **Kafka aur HTTP mein farq:** HTTP call mein dono services ka directly connected hona zaroori hota hai. Agar audit service band ho to request fail ya wait kar sakti hai. Kafka ke saath `taskflow-backend`, `task.created` event publish karke user ko foran response de sakta hai. Analytics, audit logs aur search indexer apne apne waqt par is event ko process kar sakte hain.
- **Idempotency (`event_id`):** Network problems ya consumer crash ki wajah se ek hi message dobara deliver ho sakta hai. Isay **at-least-once** delivery kehte hain. [processor.js](workers/kafka-consumer/src/processor.js) mein hum `event_id` ko `UNIQUE` constraint ke saath save karte hain aur `ON CONFLICT (event_id) DO NOTHING` use karte hain. Is se same event dobara aaye to duplicate activity row create nahi hoti.

### 7.3 Learning Exercise: Transactional Outbox Pattern

Hamare simple setup mein `backend` pehle PostgreSQL mein data save karta hai aur phir `kafkaProducer.publishTaskEvent()` call karta hai.

Socho: PostgreSQL transaction commit ho gayi, lekin **1 millisecond baad** Kafka ko event bhejne se pehle backend container crash ho gaya. Ab database mein task save hai lekin Kafka ko uski event nahi mili.

Production mein **Transactional Outbox Pattern** is problem ko solve karta hai:

1. `INSERT INTO tasks` wali **usi PostgreSQL transaction** ke andar backend event ko bhi `outbox` table mein insert karta hai.
2. Ek alag relay process (ya Debezium CDC) `outbox` table se unpublished rows read karta hai, unhein Kafka mein publish karta hai aur phir un rows ko sent mark kar deta hai.
3. Dono writes ek hi ACID transaction ka hissa hoti hain. Is liye task save hone ke bawajood event miss hone ka risk khatam ho jata hai.

---

> *Aane wale sections (Parts 4, 5 aur 8–12) Stage 5 se Stage 9 complete karte waqt add kiye jayenge. In mein SQS Queues, AWS ki basic samajh, Kubernetes, Blue-Green Deployments, CI/CD aur Terraform, Production AWS Architecture, 50+ Interview Questions aur practical Hands-On Break-Fix Exercises shamil honge.*

---

**Note:** Original `doc.md` mein Part 4, Part 5 aur Parts 8–12 abhi maujood nahi thay. Is translation mein sirf original file ka mojood content translate kiya gaya hai. Commands, file paths, environment variables, code aur technical names ko bilkul original rakha gaya hai taake tum unhein copy/paste kar sako.
