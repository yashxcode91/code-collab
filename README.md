<div align="center">

# Devnolith Studio (`CodeCollab`)

**Real-Time Collaborative Cloud IDE, Hardened Polyglot Execution Engine, Autonomous Multi-File AI Agent & Containerized Dev Sandboxes**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-Express_4-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16-pgvector-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Redis](https://img.shields.io/badge/Redis-7_BullMQ-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-Hardened_Sandboxes-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

</div>

---

## Table of Contents

- [Overview](#overview)
- [Core Capabilities](#core-capabilities)
- [System Architecture](#system-architecture)
  - [1. Edge Gateway & Service Topology](#1-edge-gateway--service-topology)
  - [2. Real-Time CRDT Collaboration Engine](#2-real-time-crdt-collaboration-engine)
  - [3. Hardened Polyglot Code Execution Pipeline](#3-hardened-polyglot-code-execution-pipeline)
  - [4. Semantic Codebase RAG & Autonomous Multi-File Agent](#4-semantic-codebase-rag--autonomous-multi-file-agent)
  - [5. Interactive PTY Terminal & Live Preview Sandboxes](#5-interactive-pty-terminal--live-preview-sandboxes)
- [Data Model Architecture (PostgreSQL + pgvector)](#data-model-architecture-postgresql--pgvector)
- [Security & Isolation Architecture](#security--isolation-architecture)
- [API & Real-Time Transport Surface](#api--real-time-transport-surface)
- [Monorepo Structure](#monorepo-structure)
- [Getting Started](#getting-started)
  - [Local Development Setup](#local-development-setup)
  - [Production Deployment (Docker Compose)](#production-deployment-docker-compose)
- [Testing & Verification](#testing--verification)

---

## Overview

**Devnolith Studio** (`codecollab`) is a full-stack, multi-service collaborative cloud IDE built as a `pnpm` TypeScript monorepo. It combines conflict-free real-time multi-cursor editing via **Yjs CRDT**, Git-style branch/snapshot version control, **BullMQ**-orchestrated non-root **Docker** code runners, **pgvector**-powered codebase retrieval (**RAG**), a self-healing **autonomous multi-file coding agent**, live interactive **PTY** container terminals, and proxied **developer preview sandboxes**.

---

## Core Capabilities

- **Real-Time Multi-Cursor Collaboration**: Binary CRDT synchronization (`yjs` + `y-monaco` + `y-protocols`) over Socket.IO with live cursor/selection awareness (10 deterministic collaborator colors), optional same-line collision prevention, optimistic concurrency control, and 1200ms debounced persistence to PostgreSQL.
- **Git-Style Branching & Immutable Snapshots**: Isolated workspace branches (`ProjectBranch`), three-way merge previews/execution, branch protection, and immutable point-in-time `BranchSnapshot` captures with line-level diffs and atomic restoration.
- **Granular RBAC & Per-File ACLs**: Workspace roles (`OWNER`, `EDITOR`, `VIEWER`) plus inherited per-folder/per-file access overrides (`EDIT`, `READ_ONLY`, `DENIED`) and explicit file locks enforced across both REST and WebSocket gateways.
- **Hardened Polyglot Execution Engine**: Isolated execution across **JavaScript (Node.js)**, **TypeScript**, **Python**, **C++**, and **Java** with interactive `stdin`, 50ms/4KB coalesced stdio streaming, and strict Linux kernel/cgroups resource clamps.
- **AI Assistant & Semantic Codebase RAG**: Streaming Server-Sent Events (SSE) AI chat (`Explain`, `Debug`, `Generate Tests`, `Review`, `Refactor`) backed by **Gemini** / **OpenAI** (plus a zero-dependency offline fallback) and 768-dimensional `pgvector` embeddings (`CodebaseEmbedding`).
- **Autonomous Multi-File Agent**: Stateful `PLANNING → EXECUTING → VERIFYING ↔ SELF_HEALING → AWAITING_REVIEW → COMPLETED` agent loop with quarantined `AgentStagedFile` diff review and atomic application.
- **Interactive Container Terminal & Live Preview**: True Linux pseudo-terminal (`Tty: true`) over `/var/run/docker.sock` streamed to `xterm.js`, paired with an authenticated HTTP/WebSocket `/preview/*` reverse-proxy gateway for live app previews.

---

## System Architecture

### 1. Edge Gateway & Service Topology

In production (`docker/compose.prod.yml`), all external traffic enters through an **Nginx 1.27** reverse proxy (`docker/nginx/nginx.conf`) that terminates TLS 1.2/1.3, enforces gateway rate limiting (`60 req/s`), and routes HTTP, SSE, and WebSocket upgrade frames across internal bridge networks.

```mermaid
flowchart TB
    Client["Browser Client (React 18 + Monaco + Yjs + xterm.js)"]

    subgraph Edge["Edge Ingress (Nginx 1.27 Alpine)"]
        GW["Nginx Gateway (:80 / :443 HTTP/2 + TLS)"]
    end

    subgraph AppNet["devnolith-prod-network (Docker Bridge)"]
        Web["@codecollab/web (Vite SPA Static Container :80)"]
        Server["@codecollab/server (Express 4 + Socket.IO + WS Gateway :4000)"]
        Worker["@codecollab/worker (BullMQ Execution Consumer)"]
        PG[("PostgreSQL 16 + pgvector (:5432)")]
        Redis[("Redis 7 Alpine: BullMQ + Pub/Sub + Rate Limits (:6379)")]
    end

    subgraph HostDocker["Host Docker Engine (/var/run/docker.sock)"]
        Runners["Ephemeral Polyglot Runners (--network=none, --read-only, uid 10001)"]
        Sandboxes["Preview Sandbox Containers (cc-sbx-*, codecollab-sandbox bridge)"]
    end

    LLM["External AI / OAuth (Gemini API, OpenAI, Google/GitHub OAuth 2.0)"]

    Client -->|"HTTPS / WSS"| GW
    GW -->|"/* (SPA)"| Web
    GW -->|"/api/* (60r/s)"| Server
    GW -->|"/socket.io/* (Upgrade)"| Server
    GW -->|"/terminal/* (WS PTY)"| Server
    GW -->|"/preview/* (WS + HTTP)"| Server

    Server -->|"Prisma ORM + vector(768)"| PG
    Server -->|"BullMQ Enqueue / ZSET Rate Limit / Pub/Sub"| Redis
    Server -->|"SSE Streaming / OAuth"| LLM
    Server -->|"Docker Engine API + Proxy"| Sandboxes

    Worker -->|"Consume runId + Fetch Source"| PG
    Worker -->|"Dequeue + HMAC-Signed Events"| Redis
    Worker -->|"Spawn Hardened Containers"| Runners
```

---

### 2. Real-Time CRDT Collaboration Engine

File collaboration is coordinated by [`YjsRoomManager`](apps/server/src/realtime/yjsRoomManager.ts) and [`socketServer.ts`](apps/server/src/realtime/socketServer.ts). Rooms are keyed deterministically as `branch:{branchId}:file:{fileId}` (`buildFileRoomKey`).

```mermaid
sequenceDiagram
    participant C1 as Client A (y-monaco)
    participant IO as Socket.IO Gateway
    participant YRM as YjsRoomManager
    participant PG as PostgreSQL (ProjectFile)
    participant C2 as Client B (y-monaco)

    C1->>IO: file:join { projectId, branchId, fileId, stateVector }
    IO->>IO: Validate JWT Cookie + Project RBAC + File ACL
    IO->>YRM: getOrLoadRoom(roomKey)
    alt Room not in memory
        YRM->>PG: Load yjsState (or seed Y.Doc from content)
    end
    YRM-->>IO: Missing Yjs diff + version + presence roster
    IO-->>C1: Ack + initial CRDT state

    C1->>IO: yjs:update (binary delta <= REALTIME_MAX_FRAME_BYTES)
    IO->>YRM: Apply update to Y.Doc & mark room dirty
    IO-->>C2: Broadcast yjs:update + awareness cursor/selection
    YRM->>YRM: Reset 1200ms debounce timer
    YRM->>PG: Flush Y.encodeStateAsUpdate(doc) + plain text content
```

**Concurrency & Consistency Safeguards:**
- **Branch Restore Barriers**: During snapshot restoration (`broadcastBranchRestored`), active room loads await `branchRestoreBarriers` and deleted file rooms are evicted immediately via `socketsLeave`.
- **Concurrent Editor Caps & Line Locks**: Enforces `Project.maxConcurrentEditors` per workspace and `Project.preventSameLineEdit` awareness checks.
- **Graceful Shutdown**: On `SIGINT` / `SIGTERM`, `yjsRoomManager.closeAll()` flushes all dirty in-memory `Y.Doc` buffers to PostgreSQL before exiting.

---

### 3. Hardened Polyglot Code Execution Pipeline

User code execution is decoupled from the API server using **Redis + BullMQ** so heavy workloads or infinite loops never block API/WebSocket threads (`apps/server/src/modules/execution/` & `apps/worker/src/services/dockerRunner.ts`).

```mermaid
sequenceDiagram
    participant UI as Studio Execution Console
    participant API as Express API Server
    participant PG as PostgreSQL (ExecutionRun)
    participant Q as Redis / BullMQ
    participant W as Execution Worker
    participant DK as Docker Runner Container

    UI->>API: POST /api/projects/:id/branches/:bid/runs
    API->>PG: Create ExecutionRun (status: QUEUED)
    API->>Q: Enqueue job { runId } (small pointer payload)
    API-->>UI: 201 Created + broadcast execution:queued

    W->>Q: Dequeue { runId }
    W->>PG: Fetch sourceCode, language, entryFileName, initialStdin
    W->>PG: Update status -> RUNNING
    W->>DK: docker run --rm --network=none --read-only --cap-drop=ALL ...

    loop Live Execution
        DK-->>W: stdout / stderr chunks
        W->>W: BoundedOutputCollector (coalesce 50ms / <= 4KB chunks)
        W->>Q: PUBLISH HMAC-SHA256 signed event -> execution:events
        Q-->>API: Verify signature & forward to execution room
        API-->>UI: Socket.IO execution:chunk
        UI->>API: execution:stdin -> Redis channel -> W -> container stdin
    end

    DK-->>W: Process exit (or timeout / cancellation SIGKILL + docker rm -f)
    W->>PG: Persist final stdout, stderr, exitCode, durationMs, status
    W->>Q: PUBLISH completion event -> UI updates run history
```

**Supported Runtimes (`docker/runners/`):**

| Language | Runner Image | Entrypoint / Behavior |
| :--- | :--- | :--- |
| **JavaScript** | `codecollab-runner-node:v1` | Direct Node.js execution (`index.js`) |
| **TypeScript** | `codecollab-runner-ts:v1` | TypeScript compilation/execution (`index.ts`) |
| **Python** | `codecollab-runner-python:v1` | Python 3 execution (`main.py`) |
| **C++** | `codecollab-runner-cpp:v1` | Two-phase: compile to `/build` -> run binary read-only (`main.cpp`) |
| **Java** | `codecollab-runner-java:v1` | Validated class/package resolution -> `javac` to `/build` -> `java` (`Main.java`) |

*(Note: When `EMBEDDED_WORKER=true` is enabled in environments without Docker-in-Docker, `embeddedWorker.ts` gracefully marks queued runs with an explicit `INFRASTRUCTURE` diagnostic message.)*

---

### 4. Semantic Codebase RAG & Autonomous Multi-File Agent

#### Semantic Indexing & RAG (`apps/server/src/modules/ai/`)
1. **AST/Line Chunking (`chunker.ts`)**: Splits branch files into overlapping chunks tracking `startLine`, `endLine`, `tokenCount`, and SHA-256 `contentHash`.
2. **Incremental Embedding (`codebaseIndex.service.ts`)**: Generates **768-dimensional vectors** (`vector(768)` in PostgreSQL). Unchanged chunks are skipped by `contentHash`, and stale chunks from deleted/truncated files are pruned. Supports external embedding APIs as well as a deterministic offline feature-hashing fallback (`OfflineMockEmbeddingProvider`).
3. **Context Injection (`ai.service.ts`)**: Semantic search results (`cosine similarity`) and active file/selection/terminal errors are injected into `GeminiAiProvider` (default `gemini-3.8-flash`) or `OpenAiProvider` (`gpt-4o-mini`) and streamed back token-by-token over SSE.

#### Autonomous Multi-File Agent (`apps/server/src/modules/agent/`)
The agent runs a strict state machine in `AgentOrchestratorService` using a sandboxed tool registry (`read_file`, `write_file`, `edit_file`, `search_codebase`, `list_directory`, `run_verification`). All file mutations are quarantined in `AgentStagedFile` until verification passes and the developer explicitly reviews and applies them.

```mermaid
stateDiagram-v2
    [*] --> PLANNING
    PLANNING --> EXECUTING: Plan steps generated
    EXECUTING --> VERIFYING: Tools staged edits to AgentStagedFile
    VERIFYING --> SELF_HEALING: Verification failed (attempts < maxSelfHealingAttempts)
    SELF_HEALING --> VERIFYING: Diagnostic patch staged
    VERIFYING --> AWAITING_REVIEW: Verification passed
    AWAITING_REVIEW --> COMPLETED: Developer applies staged diffs atomically
    PLANNING --> FAILED
    EXECUTING --> FAILED
    VERIFYING --> FAILED
    SELF_HEALING --> FAILED
    PLANNING --> CANCELLED
    EXECUTING --> CANCELLED
    VERIFYING --> CANCELLED
    AWAITING_REVIEW --> CANCELLED
```

---

### 5. Interactive PTY Terminal & Live Preview Sandboxes

- **Native PTY Terminal (`apps/server/src/modules/terminal/`)**: `DockerSocketTerminalSpawner` connects directly to `/var/run/docker.sock` via Node's `http` module (`POST /containers/:name/exec` with `Tty: true`, `User: 10001`, `WorkingDir: /workspace`), multiplexing raw terminal frames and resize events (`COLS`/`ROWS`) over `/terminal/*` WebSockets to `xterm.js`.
- **Live Preview Sandboxes (`apps/server/src/modules/sandbox/`)**:
  - `SandboxManagerService` provisions dedicated per-branch containers (`cc-sbx-{project}-{branch}`) on the isolated `codecollab-sandbox` Docker bridge network (`384MB` RAM, `0.5 CPU` default).
  - A background idle reaper sweeps every `30s` and automatically terminates containers inactive for `5 minutes` (unless an active terminal session exists).
  - `previewGatewayRouter` and `previewWebSocket.ts` authenticate preview access (owner-only via preview JWT, cookie, or auth header) and proxy HTTP + WebSocket HMR traffic cleanly under `/preview/:projectId/*`.

---

## Data Model Architecture (PostgreSQL + pgvector)

Defined in [`packages/database/prisma/schema.prisma`](packages/database/prisma/schema.prisma) using PostgreSQL 16 with the `vector` extension enabled:

| Domain | Models | Key Design Highlights |
| :--- | :--- | :--- |
| **Identity & Auth** | `User`, `Account` | Supports local password auth (`bcryptjs`) and multi-provider OAuth (`GOOGLE`, `GITHUB`). |
| **Workspaces & RBAC** | `Project`, `ProjectMember`, `ProjectFileAccess` | Project-level roles (`OWNER`, `EDITOR`, `VIEWER`) + inherited per-node overrides (`EDIT`, `READ_ONLY`, `DENIED`). |
| **VCS & Files** | `ProjectBranch`, `ProjectFile`, `BranchSnapshot`, `BranchSnapshotFile` | Self-referencing file trees (`parentKey` root uniqueness), optimistic `version` locking, binary `yjsState`, and immutable snapshots. |
| **Execution & Chat** | `ExecutionRun`, `ChatMessage` | Authoritative run state/logs (`QUEUED` -> `COMPLETED`/`FAILED`/`TIMEOUT`/`CANCELLED`) and code-anchored team chat (`file:line`). |
| **AI & RAG** | `AiConversation`, `AiMessage`, `CodebaseEmbedding`, `CodebaseIndexTask` | Multi-turn AI threads, token telemetry, suggested code patches, and `Unsupported("vector(768)")` pgvector storage. |
| **Autonomous Agent** | `AgentSession`, `AgentPlanStep`, `AgentToolCall`, `AgentStagedFile` | Full audit log of plan milestones, tool inputs/outputs, self-healing counters, and conflict-checked staged file diffs. |
| **Live Sandboxes** | `PreviewSandbox` | Tracks container ID, internal bridge IP, exposed ports, preview JWT, memory/CPU caps, and heartbeat `lastPingAt`. |

---

## Security & Isolation Architecture

1. **Container Hardening (`dockerRunner.ts`)**: Every untrusted code execution container is launched with:
   - `--network=none` (zero network egress)
   - `--read-only` root filesystem + `--tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m`
   - `--cap-drop=ALL` and `--security-opt=no-new-privileges:true`
   - `--user=10001:10001` (strict non-root UID/GID)
   - `--pids-limit=64`, `--memory=256m`, `--memory-swap=256m`, `--cpus=0.5`, `--ulimit nofile=64:64`, `--ulimit fsize=10485760:10485760`
   - Strict runner image allowlist validation (`validateRunnerImage`), path traversal blocking, and Java main class/package regex sanitization to prevent argument or shell injection.
2. **Authentication & Session Protection**:
   - HttpOnly cookie-backed JWT access + refresh tokens (`auth.middleware.ts`) with fail-fast startup validation (`validateJwtConfig`).
   - OAuth 2.0 browser flows supporting Google (with PKCE) and GitHub.
3. **Origin, CSRF & Header Defense**:
   - Strict canonical origin validation (`getAllowedOrigin`, `isAllowedOrigin`) enforced on credentialed CORS and state-changing CSRF middleware (`csrf.middleware.ts`).
   - Defensive headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`, `Strict-Transport-Security` in production) via `securityHeaders.middleware.ts` and Nginx.
4. **Distributed Rate Limiting & Signed Internal Bus**:
   - Atomic Redis Lua `ZSET` sliding-window rate limiters (`consumeSlidingWindowLimit`) on auth, snapshot, AI, and execution endpoints, alongside Nginx gateway `limit_req_zone` (`60r/s`, `burst=30`).
   - Worker-to-server execution Pub/Sub events are signed and verified using canonical JSON + **HMAC-SHA256** (`EXECUTION_PUBSUB_SECRET`).

---

## API & Real-Time Transport Surface

### REST Endpoints (Mounted under `/api` & `/preview`)

- **`/api/health`**: Service readiness and database/Redis liveness probes.
- **`/api/auth`**: `/register`, `/login`, `/logout`, `/refresh`, `/me`, `/google`, `/google/callback`, `/github`, `/github/callback`.
- **`/api/projects`**:
  - Workspaces & Members: `GET/POST /`, `GET/PATCH/DELETE /:projectId`, `POST/PATCH/DELETE /:projectId/members`
  - Branches & Merges: `GET/POST /:projectId/branches`, `PATCH/DELETE /:projectId/branches/:branchId`, `GET .../merge/preview`, `POST .../merge`
  - Files, Locks & ACLs: `GET/POST .../files`, `GET/PATCH/DELETE .../files/:fileId`, `POST/DELETE .../files/:fileId/lock`, `GET/PUT/DELETE .../files/:fileId/access`
  - Code Execution: `GET/POST .../runs`, `GET /runs/:runId`, `POST /runs/:runId/cancel`
  - Snapshots: `GET/POST .../snapshots`, `GET/DELETE .../snapshots/:snapshotId`, `GET .../diff`, `POST .../restore`
  - AI & RAG: `POST .../ai/stream` (SSE), `GET/POST/DELETE .../ai/conversations`, `POST .../ai/index`, `GET .../ai/index/status`, `POST .../ai/search`
  - Autonomous Agent: `POST .../agent/sessions`, `GET .../agent/sessions/:sessionId`, `POST .../stream` (SSE), `POST .../apply`, `DELETE .../staged`, `POST .../cancel`
  - Sandboxes & Chat: `POST .../sandbox/start|ping|stop`, `GET .../sandbox/status|logs`, `GET/POST /:projectId/chat`
- **`/api/feedback`**: Platform feedback submission and retrieval.
- **`/preview/:projectId/*`**: Authenticated reverse proxy into active sandbox containers.

### WebSocket & Real-Time Channels
- **`/socket.io/*`**: Yjs binary delta sync (`yjs:update`), cursor/presence awareness, execution room chunk streaming, `stdin` forwarding, workspace chat, and branch/snapshot broadcast events.
- **`/terminal/*`**: Raw bidirectional WebSocket PTY streaming and terminal window resize synchronization.
- **`/preview/*` (WS Upgrade)**: Transparent WebSocket proxying (e.g., Vite HMR) inside live developer sandboxes.

---

## Monorepo Structure

```text
.
├── apps/
│   ├── web/                # React 18, Vite 6, Tailwind, Monaco Editor, Yjs, xterm.js, Zustand, React Query
│   ├── server/             # Express API, Socket.IO gateway, YjsRoomManager, RAG/Agent, Preview & PTY proxies
│   └── worker/             # BullMQ consumer, Docker sandbox runner, stale run/container reconciliation
├── packages/
│   ├── database/           # Prisma schema (PostgreSQL 16 + pgvector), migrations, generated client
│   ├── shared/             # Shared Zod schemas, DTO types, realtime protocol contracts & limits
│   └── tsconfig/           # Base TypeScript compiler presets
├── docker/
│   ├── runners/            # Non-root hardened Dockerfiles (node, ts, python, cpp, java) + build-all.sh
│   ├── nginx/              # Production HTTP/2 TLS reverse proxy & WS upgrade configuration
│   ├── compose.dev.yml     # Local PostgreSQL (pgvector:pg16, :5433) + Redis (:6379)
│   └── compose.prod.yml    # Full 6-container production stack (gateway, web, server, worker, postgres, redis)
├── e2e/                    # Playwright end-to-end tests
├── scripts/                # Cloud deploy, production verification & realtime WebSocket load-testing scripts
└── docs/                   # Architecture handbooks, production ops manual & daily engineering logs
```

---

## Getting Started

### Prerequisites
- **Node.js** `>= 20` & **pnpm** (`12.x` via `packageManager` / Corepack)
- **Docker** & **Docker Compose** (required for Postgres, Redis, and isolated execution/sandbox containers)

### Local Development Setup

1. **Install dependencies:**
   ```bash
   pnpm install
   ```

2. **Start local PostgreSQL (`pgvector:pg16` on `127.0.0.1:5433`) and Redis (`127.0.0.1:6379`):**
   ```bash
   docker compose -f docker/compose.dev.yml up -d
   ```

3. **Configure environment variables:**
   Copy `apps/server/.env.example` to `apps/server/.env` (and configure `DATABASE_URL`, `REDIS_URL`, `JWT_*` secrets, `CLIENT_URL=http://localhost:5173`, plus optional `GEMINI_API_KEY` or OAuth keys).

4. **Build shared packages, generate Prisma client, and run migrations:**
   ```bash
   pnpm --filter @codecollab/database generate
   pnpm --filter @codecollab/database migrate:dev
   pnpm --filter @codecollab/shared build
   ```

5. **Build the hardened execution runner images:**
   ```bash
   sh docker/runners/build-all.sh
   ```

6. **Run the full monorepo (`web`, `server`, and `worker`) in parallel:**
   ```bash
   pnpm dev
   ```
   - Web Studio: `http://localhost:5173`
   - API Server: `http://localhost:4000` (`/api/health`)

---

### Production Deployment (Docker Compose)

1. **Create production environment file:**
   ```bash
   cp .env.production.example .env.production
   ```
   Populate strong cryptographic values (`openssl rand -base64 48`) for `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`, `EXECUTION_PUBSUB_SECRET`, and set `FRONTEND_ORIGIN`.

2. **Build runner images on the host and boot the 6-service stack:**
   ```bash
   sh docker/runners/build-all.sh
   docker compose up -d --build
   ```

3. **Run production database migrations:**
   ```bash
   pnpm db:migrate:prod
   ```

4. **Verify deployment health:**
   ```bash
   sh scripts/verify-production.sh
   ```

---

## Testing & Verification

| Suite | Command | Coverage |
| :--- | :--- | :--- |
| **Workspace Unit & Integration Tests** | `pnpm test` | Server (`auth`, `oauth`, `projects`, `realtime`, `sandbox`, `terminal`, `ai`, `codebaseRAG`, `agent*`, `snapshots`, `security`), Web (`hooks`, `components`), Worker (`dockerRunner`) |
| **Playwright End-to-End** | `pnpm test:e2e` | Browser flows across landing, auth, studio IDE, and realtime collaboration |
| **Realtime Socket Load Test** | `pnpm test:load` | Concurrent WebSocket/Yjs stress validation (`scripts/load-test-realtime.ts`) |
| **Full Monorepo Build** | `pnpm build` | Type-checks and builds `packages/*` and `apps/*` |
