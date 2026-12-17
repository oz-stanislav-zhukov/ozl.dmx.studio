---
name: ozl-node-structure
description: The owner's standard for a Node.js backend: microservices (gateway + services), public API as GET|POST /methods/service.method (multipart for files), PostgreSQL with mandatory auto-migrations through one db package, Redis, BullMQ queues, NATS events, layers, naming, 300-line limit. Load it whenever the owner asks to create, extend or refactor a Node.js backend, API, worker or microservice, before writing or moving any file. Works with app-structure (structure_propose / structure_scan / structure_save). Русский - стандарт структуры Node.js бэкенда (микросервисы, Postgres, автомиграции, Redis, очереди); загружай при создании или рефакторинге бэкенда.
---

# Node.js backend structure / Структура Node.js бэкенда

Standard of the owner, derived from two real backends (`ozl.ozprotect.node`, style A: plain JS, express + socket.io; `node-back`, style B: TypeScript pnpm monorepo of services) and then fixed by the owner's decisions below. Templates: `templates.md`; analysis of the old backends and what is still open: `analysis.md` (read them with the skill resource tool).

## Owner decisions (2026-11-17), they override the old two-style split / Решения владельца
- Layout and naming like style A (transport by category, PascalCase files for modules and categories), but built as MICROSERVICES: each service is its own deployable, the shape of node-back (`services/*` + `packages/*`).
- One public API shape for everything: `https://api.<domain>/methods/<service>.<method>` and `https://api.<domain>/methods/<service>.<category>.<method>` (GET or POST), GET and POST are the SAME: the gateway accepts both on every method and merges query and body into one `params` (body wins). POST is required only where GET does not fit: file uploads, big payloads, secrets that must not sit in a URL; such methods are marked `postOnly` in the registry and a GET to them answers `post_required`. POST bodies are `multipart/form-data` (plain fields, files as file parts); `application/x-www-form-urlencoded` is accepted too. Writes are NOT forbidden on GET (the owner's rule), but keep them idempotent-friendly. Answer is JSON. The gateway splits the name on dots: the FIRST part is the service (the microservice: `wall`, `account`, `users`, `audio`), the last part is the method, an optional middle part is the category inside that service. So the service is read straight from the name; a category is used only when a service has a large surface (the owner usually used just `service.method`).
- Database: PostgreSQL (not MySQL) for new services, with MANDATORY auto-migrations and one proper shared DB package (`@ozl/db`). Old MySQL projects stay as they are until the owner asks.
- Language TypeScript strict, ESM, pnpm workspace, Fastify (gateway and HTTP edges), pino logs, vitest tests, Redis, BullMQ queues, NATS JetStream between services, gRPC for synchronous calls.
- Schema per service in one Postgres by default; when starting a NEW project ASK the owner (in the structure proposal notes) whether to keep one database with schemas or give each service its own database.
- Between services: gRPC for sync calls, NATS JetStream for events AND NATS request/reply where a call should be decoupled or load-balanced across pods (queue groups). Pick per method, write the choice in the registry.
- Which methods use NATS request/reply instead of gRPC is the model's own call per project: gRPC by default for typed sync calls with deadlines, NATS request/reply when decoupling, pod load-balancing (queue groups) or fire-and-forget-with-reply fits better; note the choice in the registry.
- Realtime auth: the socket handshake is checked with the same JWT/JWKS verification as the gateway (shared code in `@ozl/auth`), scopes per event as for HTTP methods.
- Realtime: a separate `services/realtime` (socket.io + Redis adapter, presence in Redis). Socket events are named exactly like HTTP methods: `category.method` / `category.sub.method`, same zod contract, same module underneath; domain events from NATS fan out to sockets. HTTP and socket are two transports of the same methods.
- Queries: plain parameterized SQL in repositories, no query builder or ORM. `@ozl/db` has a small helper for dynamic WHERE/ORDER with whitelisted columns.
- Repository layer is a rule, not an option. File limit about 300 lines is hard for new code. Old giant files are touched only when the owner asks; then ask first.

## Stack for a new backend / Стек
| Need | Choice | Why |
|---|---|---|
| Runtime | Node 24 LTS, TypeScript strict, NodeNext ESM, `tsx` in dev, `tsc` build | owner standard (B) |
| Packages | pnpm workspace (`services/*`, `packages/*`) | disk-efficient, strict deps, fast CI |
| HTTP edge | Fastify + `@fastify/multipart` + `@fastify/rate-limit` | fastest and schema-first, multipart native, first-class pino |
| Validation | zod per method | one source for types and checks |
| Database | PostgreSQL via `pg` pool in `@ozl/db`, plain parameterized SQL (`$1`), no ORM | transparent SQL, bigint ids come back as strings |
| Migrations | forward-only `NNN_name.sql`, run automatically at service start | see "Database package" |
| Cache, locks, rate limit, presence | Redis (`ioredis`) in `@ozl/cache` | do not avoid Redis: hot reads, distributed locks, counters, sessions |
| Job queues, delayed and repeatable jobs | BullMQ on Redis in `@ozl/queue` (this is the queue service you forgot the name of) | retries, backoff, schedules, dead letters |
| Events between services | NATS JetStream in `@ozl/bus` plus transactional outbox | durable, replayable, decoupled |
| Sync service-to-service call | gRPC (`@ozl/contracts` proto), deadline on every call | typed, fast; never plain HTTP between services |
| Logs, health | pino with redaction to stdout, `/health` (liveness, readiness) and `/status` (uptime, version, git sha, dependency state) | light: no Prometheus, Loki or Grafana unless the owner asks for them later |
| Tests | vitest, next to code, DB and Redis mocked in unit tests, testcontainers only for `*.int.test.ts` | fast by default |

## Public API shape / Форма API
- Gateway service (`services/gateway`) is the ONLY public edge. Route: `GET|POST /methods/:method` (same handler). It parses multipart, validates auth (JWT/JWKS), finds `service.method` or `service.category.method` in a static allowlist registry (unknown name = `method_not_found`, fail-closed), checks scopes, calls the owning service by gRPC with a sanitized auth context, and answers with the response envelope below.
- Socket transport (realtime service) uses the same names as events: `wall.comments.create`. Every part is camelCase, in HTTP and in socket events alike: `users.getUsers`, `account.saveSettings`, `wall.getPost`, `wall.comments.create`, `account.privacy.setVisibility`. Pattern: `^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$` (service, optional category, method). Case is kept as written, never lowercased or snake_cased; one optional category level, no deeper.
- Services expose the same method names internally; the first name part IS the service, the registry only holds the allowlist, scopes and transport (gRPC or NATS) per method. A service never serves public HTTP itself except health, metrics and webhooks the owner asks for.
- Ids cross every boundary as decimal strings. Files: the gateway streams file parts to the owning service or storage, never buffers big uploads in memory.

## Request context and response standard / Контекст запроса и формат ответа
Taken from `ApiController` of ozProtect and kept 1:1 in spirit, so old clients and the owner's habits keep working.

**Server identity (env, same names in every service and in `.env.example`, `k8s/configmap.yaml`):**
`SERVER_ID` (default `s1`), `SERVER_TAG` (default `<domain>.<project>`, for example `ozl.ozprotect`), `SERVER_NAME` (human name, for example `ozProtect Services`), `APP_VERSION` (default from `package.json`), optional `DEDICATED_PROJECT_ID` (then the server id in answers is `d<id>`). Every HTTP answer also sets headers `Server: <SERVER_ID>`, `X-Server-Tag`, `X-Server-Name`.

**Request context (one per request, built by the gateway; the first eight fields are the owner's fixed standard, the rest are additions; `req` and `res` never go below the `api` layer):**
```ts
ctx = {
  service: req.params.service,
  category: req.params.category ?? null,   // null for service.method
  method: req.params.method,
  params: { ...req.query, ...req.body },   // body wins over query; the ONLY place handlers read input from
  get: req.query,
  post: req.body,
  req, res,                                // raw transport objects, used only by the gateway code
  // standard additions (TypeScript, same ctx): files, auth, ip, requestId, param()/body()/query()
}
```
Handlers read input through `ctx.param(name)`, `ctx.body(name)`, `ctx.query(name)` (like `GetParam / GetBody / GetQuery`) and validate it with zod. `ip` is the first `x-forwarded-for` entry, IPv4 taken out of `::ffff:` form, loopback is null. A context answers ONCE: a second `response`/`error` call is logged as `EXPIRED` and ignored.

**Response envelope (HTTP and socket acks, always the same):**
```json
{ "info": { "about": "ozProtect Services", "server": "ozl.ozprotect/s1", "service": "wall", "category": "comments", "method": "create" },
  "status": "success", "response": { } }
{ "info": { ... }, "status": "error", "error": { "name": "access_denied", "message": "..." } }
```
- `status` is `success`, `error` or `warning` (an enum shared in `@ozl/contracts`); `response` only on success, `error` only on error. Extra top-level data (cursor, count) may be added next to `response`; `debug` appears only when debug-in-response is on, never in production.
- `info.server` is `<SERVER_TAG>/<SERVER_ID>` (or `<SERVER_TAG>/d<DEDICATED_PROJECT_ID>`). `info` carries NO request params: they can hold tokens, passwords and keys.
- Error `name` is `snake_case` from the registry; `message` comes from the registry text (a caller may override it); extra fields (`details`) are merged into `error`. The unknown error name still answers with that name, never a stack trace.
- HTTP status stays 200 for domain errors (the client reads `status`); 4xx/5xx only for broken transport (bad multipart, payload too large, gateway down), with the same envelope when possible.
- Between gateway and services the internal result is `{ ok, response | error }`; ONLY the gateway (and realtime for sockets) wraps it into the public envelope with `info`.

## Database package / Пакет базы (`packages/db`, `@ozl/db`)
Mandatory, every service uses it, nobody creates `new Pool` elsewhere. It provides:
- `createDb(options)` from env (`DB_URL` or host/port/name/user/password, pool size, statement and connect timeouts), primary pool and optional read pool, `db.query(sql, params)`, `db.one`, `db.maybeOne`, `db.tx(async (t) => ...)` with commit/rollback, `db.read` for lag-tolerant reads, slow-query log, pool state for `/status`, graceful `close()`.
- `migrate(db, { dir, schema })`: AUTO-migration run in `main.ts` BEFORE the service starts listening or working. Reads `migrations/NNN_name.sql` in order, takes `pg_advisory_lock` so only one pod migrates, creates `schema_migrations(name, checksum, applied_at)`, applies each file in its own transaction, stores a sha256 checksum. If an applied file changed (checksum mismatch) or a migration fails: the process exits with an error, it never starts half-migrated. Forward-only, no `down`. Concurrent `CREATE INDEX` files use a `-- no-transaction` header.
- One schema (or database) per service, only that service writes its tables; others use its methods or events. `search_path` is set per service by the package.
- Test helper for a migration check: apply all files to an empty database in one `*.int.test.ts`.
Never skip auto-migration, never ask the owner to run migrations by hand, never edit an applied file: add a new one.

## Redis, queues and events: when to use / Когда что
- Redis cache: read-heavy lookups, key `service:entity:id`, TTL always set, invalidate after writes in the service module.
- Redis lock/counter: distributed lock around cron-like jobs, rate limits, idempotency keys, presence.
- BullMQ queue: work that can be late or retried (emails, media processing, webhooks, imports, scheduled posts). Worker in `workers/<Job>.worker.ts` with its own entry, concurrency set, retries with backoff, failed jobs kept for inspection.
- NATS JetStream event: "something happened" for other services (`wall.post.created`). Publish from a transactional outbox row written in the same DB transaction, a publisher worker drains it. Consumers are idempotent (dedupe by event id).
- gRPC: you need the answer right now from another service.
- Never: share another service's tables, call another service's DB, use Redis as the primary store of business data, use events when the caller needs the result.

## Deploy, regions, k3s
Separate skill `ozl-k3s-regions`: regions as clusters, primary DB and read replicas, Telegram worker node, deploy script, light health and uptime. Load it when the owner talks about k3s, regions, domains, replicas or deployment.

## Common rules (kept from both old backends) / Общее
- Transport is THIN: params, auth, access, call module, map result. Logic in `modules`, SQL in `repositories`.
- Access checks first in every method before any write or sensitive read; for projects with tenants or isolation, check that dimension too.
- Errors are stable `snake_case` names (`access_denied`, `incorrect_data`, `no_data`), registered in one place (`errors.ts` per service plus common ones in `@ozl/contracts`), translated by the client. Expected errors are returned, not thrown.
- Config only from env, parsed once with zod, fail fast; `.env.example` always updated; secrets never logged or committed.
- Process safety: `unhandledRejection` logged, `uncaughtException` log and exit 1, SIGTERM/SIGINT graceful shutdown (stop workers, drain, close pools).
- Background work has its own entry file, never started from a request.
- Root: `AGENTS.md`, `README`, `docs/`, Dockerfile per service, compose for local, `k8s/` or `deploy/`, `.env.example`.
- Normalize and clamp input at module boundaries; writes idempotent where practical; parameterized SQL only.

## Reference tree / Эталонное дерево
```
repo/
  AGENTS.md  README.md  docs/  .env.example  docker-compose.yml  k8s/  deploy/
  package.json  pnpm-workspace.yaml  tsconfig.base.json
  scripts/                      ops and one-off tools, never imported by services
  packages/                     one concern per package
    config/  db/  cache/  queue/  bus/  auth/  contracts/  observability/  outbox/  testing/
  services/
    gateway/                    public edge: GET|POST /methods/<service>.<method>
      src/main.ts  src/MethodRegistry.ts  src/Multipart.ts  src/Auth.ts
    <name>/                     one deployable (wall, users, messages ...)
      package.json  tsconfig.json  Dockerfile
      migrations/001_name.sql   forward-only, auto-applied at start
      src/
        main.ts                 wiring: config, db, migrate, clients, transport, workers, shutdown
        errors.ts               error names of this service
        api/<Service>.ts                methods `service.method`: validate, access, call module (thin)
        api/<Category>.ts               methods `service.category.method` (only when used)
        api/<Service>.test.ts
        modules/<Feature>.ts            business logic, injected deps
        repositories/<Feature>.repository.ts   SQL only
        workers/<Job>.worker.ts         BullMQ processors, outbox publisher, schedulers
        events/<Event>.consumer.ts      NATS consumers
        shared/                         types, constants, small pure helpers of this service
```
A feature folder is allowed once it has 3+ files (`modules/Photos/`). Tests sit next to the file they test.

## Layers: role, FORBIDDEN, direction / Слои
Direction: `main` -> `api` -> `modules` -> `repositories` -> `@ozl/db`; `workers` and `events` -> `modules`. Never upward, no cycles. A service reaches another service only through gRPC client or events.
- **main**: wiring, migrate, start, shutdown. FORBIDDEN: logic, SQL, handler bodies.
- **api**: zod validation, auth, access, call module, return result. FORBIDDEN: SQL, rules, loops over data, handler over about 30 lines.
- **modules**: rules, transactions (`db.tx`), orchestration of repositories, cache, queue, bus, clients, idempotency. FORBIDDEN: request/reply objects, HTTP, reading `process.env`.
- **repositories**: SQL and row mapping only. FORBIDDEN: access rules, calls to other services, cache.
- **workers/events**: take a module, idempotent, bounded batches. FORBIDDEN: started from a request, SQL inline.
- **packages**: shared by 2+ services, one concern each. FORBIDDEN: `utils` dumps, domain logic of one service.
- **migrations**: schema only, forward-only, one owner service per table.

## Naming / Имена
- Module, category and class files PascalCase (`Wall.ts`, `Billing.ts`, `api/Wall.ts`, `api/Comments.ts`) with a lowercase role suffix when the role is not obvious: `Wall.repository.ts`, `Wall.worker.ts`, `Wall.test.ts`, `Wall.int.test.ts`. Folders: `api`, `modules`, `repositories`, `workers`, `events`, `shared`, `migrations`, `services`, `packages`, `scripts` lowercase; a category file or folder is PascalCase.
- Methods camelCase verb-first. Packages `@ozl/<concern>`. Env `UPPER_SNAKE`. DB tables and columns `snake_case`, plural tables. Events `service.entity.past_tense` (`wall.post.created`). Redis keys `service:entity:id`. Migrations `NNN_name.sql`.

## Limits / Лимиты
- File about 300 lines is split (hard stop 450); function about 60; handler about 30; 4 parameters or fewer. Folder over about 12 files: group by feature.
- No `utils`, `helpers`, `misc`, `common` files inside a service. One responsibility per file.
- Old giant files (for example `Billing.js`, `messages.service.ts`): do not refactor on your own; ask the owner first.

## Adding a feature step by step / Новая фича по шагам
1. Find the owning service (`structure_scan` or the tree). New domain that has its own data and scale: a new service, copy the shape above.
2. Migration first: new `NNN_name.sql` in that service (auto-applied at start).
3. Error names in `errors.ts`; contract (zod input/output) next to the handler.
4. Repository (SQL), then module (rules, transaction, cache, outbox row), then the thin handler in `api/<Service>.ts` (or `api/<Category>.ts`).
5. Register the method in the gateway `MethodRegistry` (allowlist, scopes) and in the service method list.
6. Async parts: BullMQ worker for retries/delays, NATS event for other services, both with their own files.
7. Tests next to the code: rules, access denial, validation, idempotency; run narrow tests, `tsc --noEmit`.
8. Update `.env.example`, docs and `AGENTS.md` if a contract, env var or script changed.

## Workflow with app-structure: new vs existing project / Новый и существующий проект
1. **New backend (no code yet):** do NOT start from this standard silently. Load `app-structure`, ask via `structure_propose` with 2 or 3 genuinely different structures. One of them is built by THIS standard and its title/description says plainly "ozl-node-structure standard" (gateway + services, Postgres, Redis/BullMQ/NATS, `/methods/` API); the others are real alternatives (for example one monolith in style A, or fewer coarser services). Put the open questions into the variants' notes (schema per service or database per service, is realtime needed, which queues). Stop, wait, `structure_get`, build exactly by the chosen graph, then `structure_save`.
2. **Existing backend:** the existing structure wins. Call `structure_scan` first, read `STRUCTURE.md` if present, write new code in the project's own layout, language, database, naming and test runner (a MySQL, JS or monolith project stays that way). Where the standard would clearly improve things (giant files, logic in handlers, no repository layer, no auto-migrations, hand-rolled queues or polling instead of BullMQ/NATS), do not rewrite: call `structure_propose` with the improved structure (one variant marked "ozl-node-structure standard", one minimal-change variant), wait for the owner, and move step by step only what he picked. Old giant files are touched only when he agrees.
3. **Small feature in a project that already follows the standard:** no new graph, use "Adding a feature".

## Checklist before handing over / Чек-лист
- [ ] Public API is `GET|POST /methods/<service>[.<category>].<method>` multipart through the gateway, registered in the allowlist.
- [ ] Layers respected: no SQL in api/modules, no request objects in modules, no upward imports, no cycles.
- [ ] Every method validates input (zod) and checks access before writing.
- [ ] Errors are registered names; no secrets or tokens in logs or responses.
- [ ] Answers use the envelope (`info` + `status` + `response`/`error`), `info` has no request params, server headers and `SERVER_ID/SERVER_TAG/SERVER_NAME` env are set.
- [ ] All env in config + `.env.example`; nothing hardcoded.
- [ ] Postgres via `@ozl/db`; new migration file; auto-migration runs in `main.ts`; SQL parameterized; ids as strings.
- [ ] Redis/BullMQ/NATS used where they fit (cache, retries, events), not bypassed with ad-hoc timers or polling.
- [ ] No file over about 300 lines, no function over about 60, no `utils` dump.
- [ ] Workers have their own entry and graceful shutdown; process handlers installed.
- [ ] Tests written and run; `tsc --noEmit` passes.
- [ ] `structure_save` called if the structure changed; docs updated.

## Русский кратко
Микросервисы в стиле A: PascalCase-файлы, слои `api` -> `modules` -> `repositories` -> `@ozl/db`. Единый публичный API: `GET|POST api.<домен>/methods/<сервис>[.<категория>].<метод>` (GET и POST равнозначны, POST обязателен только для файлов и больших тел), через gateway со статическим реестром методов. PostgreSQL с обязательными автомиграциями при старте (пакет `@ozl/db`, advisory lock, контрольные суммы, только вперёд). Redis для кэша, блокировок и лимитов, BullMQ для очередей, NATS JetStream для событий между сервисами (через outbox), gRPC для синхронных вызовов. TypeScript, pnpm, Fastify, zod, pino, vitest. Файл больше ~300 строк делится, функция больше ~60 тоже; старые гиганты трогать только по просьбе владельца. Сначала `structure_scan` или `structure_propose`, потом код.
