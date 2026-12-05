# Orchestrator

Full-stack platform that plans and executes subtasks (DAG) on code repositories using AI models (OpenAI-compatible and CLI-based) and specialized workers, with SSE streaming to a React UI.

## Features

- Automatic routing and planning with LLMs (`full-dag`, `direct-answer`, `single-worker`).
- Parallel execution with per-subtask isolation (Git worktree, temp copy, or direct).
- Automatic change verification and manual approval via diff.
- Real-time SSE events; sessions and chats persisted in SQLite.

## Structure

```
packages/shared/   shared contracts and types (Session, Subtask, Events)
server/            Bun + Hono backend (REST API + SSE)
web/               React 19 + Vite 6 + Tailwind SPA
```

## Flow

```mermaid
flowchart TD
    A[POST /api/v1/orchestrate] --> B[OrchestrateTaskUseCase]
    B --> C[TaskRouter.classify]
    C --> D{Strategy}
    D -->|direct-answer| G[Direct answer]
    D -->|single-worker| H[Single worker]
    D -->|full-dag| E[TaskPlanner.createPlan]
    E --> F[DagRunner]
    F --> W[Isolated workspace + WorkerAgent]
    W --> M[Merge + cleanup]
    M --> V[Verification]
    G --> Z[done event]
    H --> Z
    V --> Z
```

## Requirements

- Bun
- Git
- Optional: Python, Rust, or Go if inspected repos use them

## Quick start

```bash
bun install
bun dev
```

Server at `http://127.0.0.1:3001`; Vite UI at `http://localhost:5173`.

## Environment variables

| Variable | Description | Default |
|----------|-------------|---------|
| `HOST` | Bind host | `127.0.0.1` |
| `PORT` | Port | `3001` |
| `API_TOKEN` | Bearer token; required if `HOST` is not loopback | — |
| `ODU_LLM_API_KEY` | ODU provider API key | empty |
| `LLM_BASE_URL` | ODU provider base URL | from `config.json` |
| `ORCHESTRATOR_CONFIG_PATH` | Path to `config.json` | `../../config.json` |
| `ROUTER_MODEL_ID`, `PLANNER_MODEL_ID`, `DIRECT_ANSWER_MODEL_ID` | Default models | from `config.json` |
| `ALLOWED_REPO_ROOTS` | Allowed repository roots | — |
| `ORCHESTRATOR_DB_PATH` | SQLite file | `data/orchestrator.db` |

Providers (`odu`, `codex`, `agy`) are defined in `server/config.json`.

## API (`/api/v1`)

| Route | Description |
|-------|-------------|
| `POST /orchestrate` | Start an orchestration (SSE) |
| `GET /sessions`, `GET/DELETE /sessions/:id` | List, get, and delete sessions |
| `GET /sessions/:id/diff` | Generated diff |
| `POST /sessions/:id/approve`, `/reject` | Approve or reject |
| `GET /chats`, `GET/DELETE /chats/:id`, `POST /chats/stream` | Direct chats (SSE) |
| `GET /providers`, `/providers/groups`, `/providers/groups/:id` | Providers and groups |

`GET /health` is public; everything else requires the token when the host is not loopback.

## Scripts

| Command | Action |
|---------|--------|
| `bun dev` | Run `dev` in all workspaces |
| `bun test` | Server tests |
| `bun run typecheck` | Typecheck `web` and `server` |
| `bun run build` | Build the web app |

## License

Private project for internal use.
