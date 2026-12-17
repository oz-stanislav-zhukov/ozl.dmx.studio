# Analysis of the two backends / Разбор двух бэкендов

Read with `read_skill` name `ozl-node-structure`, resource `analysis.md`. Snapshot of the repositories on 2026-11-17: `F:\Work\node-back` (B) and `E:\ozProtect\ozl.ozprotect.node` (A).

## What each one is
- **A, ozl.ozprotect.node**: one Node process (`server.js`) with express HTTP (`api/<category>/<Category>.js`, method `category.method`) and socket.io (`socket/client|server|front|checker/*.mjs`), business logic in about 90 files of `modules/` (+ `modules/sub`, `modules/third` for outside APIs), `common/` (ApiController, MySql with primary and read pools, Validator, ApiNet, errors, status), `states/`. Separate entries `cron-worker.js`, `telegram-worker.js`. Plain JavaScript, ESM, npm, knex migrations with `.sql` files, `node:test` in `tests/` (hundreds of files named by behavior), k8s manifests including `k8s/dedicated`. Rules for agents in `AGENTS.md` and `CLAUDE.md`.
- **B, node-back**: pnpm workspace `services/*` (about 25 services: wall, messages, photos, users, wallet...) + `packages/*` (config, database, auth, contracts with proto, domain-runtime, outbox, maintenance, observability, testing). Each service has `src/main.ts`, `database.ts`, `migrate.ts`, `<feature>.service.ts`, `outbox.publisher.ts`, `cleanup.ts`, `*.worker.ts`, tests beside code, and `migrations/NNN_name.sql`. TypeScript strict, NodeNext ESM, vitest, zod, pino, prom-client, gRPC between services, NATS JetStream for events, Redis, MySQL with service-owned schemas. `services/api` is the gateway (NestJS-style `gateway/*.ts` with a fail-closed method registry) and still contains the legacy JS layout (`api/`, `modules/`, `socket/`) of style A.

## Common (the base of the skill)
ESM; Node 22/24; MySQL + `mysql2/promise` wrapped once; parameterized SQL; forward-only migrations; thin transport + logic in modules/services; access check first; stable error names; env-only config with `.env.example`; redaction of secrets; process handlers; separate entries for workers/cron; graceful shutdown; mock-based unit tests; `AGENTS.md` at the root; Docker + k8s; ids as strings across boundaries (A uses json-bigint on sockets); outbox/cleanup/idempotency patterns for reliability; project-wide rule "search for an existing pattern before adding a new one".

## Differences and which is better
| Topic | A | B | Verdict |
|---|---|---|---|
| Types | none (JSDoc comments) | strict TS | B: catches contract drift |
| Deps | module-level singletons imported directly | constructor injection | B: easier tests; A mocks with `t.mock.method` which works but is brittle |
| Validation | hand-written `Validator`, clamps in modules | zod schemas at the edge | B |
| Errors | `api.Error(name)` + JSON registry with messages | `failure(code, name, message)` result | both name-based; keep names, put messages on the client |
| Logging | `Debug.Info/Error` colored console | pino JSON + redaction + prom metrics | B for production |
| Layout | by transport (`api`, `socket`) then flat `modules` | by service, flat `src` with role suffixes | depends on deployment shape, see below |
| Tests | central `tests/`, one behavior per file | colocated | colocated is easier to keep in sync, A's behavior naming is good, keep it |
| Migrations | knex wrapper over `.sql`, timestamped | plain numbered `.sql` + own runner | B simpler; A's timestamps avoid merge conflicts between agents |
| Cross-process | Redis adapter for socket.io, global Redis notify only | gRPC + NATS | not comparable, depends on topology |
| Size discipline | no limit; `Billing.js` 2135, `Check.js` 1961 lines | no limit; `messages.service.ts` 10741, `wall.service.ts` 4452 lines | BOTH violate the 300-line rule: the main debt |

When to pick the shape: one product, one team, one deploy, realtime sockets to several clients -> A's layout (transport folders by caller). Several domains that scale, deploy and own data separately -> B's `services/` + `packages/`. In both, give each feature its own file set instead of growing one service file.

## Owner answers (2026-11-17) and what they changed / Ответы владельца
1. Default: like A but built as microservices; public API always `POST api.<domain>/methods/<category>[.<sub>].<method>`, multipart/form-data. Done: gateway + services layout in SKILL.md.
2. File names PascalCase (A). Done.
3. Test runner left to me: vitest (TypeScript, colocated, fast, mocks), `node:test` stays only in old A code.
4. Repository layer: yes, always (SQL only). Done.
5. 300 lines is a hard rule for new code; old giants only when the owner asks, and ask first.
6. Framework left to me: Fastify for HTTP edges (schema-first, native multipart, pino), gRPC between services.
7. Package manager left to me: pnpm workspace.
8. Logging: pino.
9. Redis not to be avoided: cache, locks, rate limits, BullMQ queues (the queue service the owner could not name), NATS JetStream for events between services, outbox pattern. Done.
Also: PostgreSQL instead of MySQL for new services, mandatory auto-migrations at service start through one shared `@ozl/db` package. Old MySQL projects are not migrated unless the owner asks.

## Follow-up decisions (2026-11-17, second round)
- Schema per service for now; the skill tells the model to ask the owner about a separate database when starting a new project.
- NATS is needed: events and request/reply, next to gRPC for sync calls.
- Query builder: none, plain SQL plus a small dynamic-WHERE helper in `@ozl/db` (my decision).
- Realtime: separate service, socket events named `category.method` like the HTTP methods (my decision).
- New projects: always offer structures through `structure_propose`, one of them labeled "ozl-node-structure standard". Existing projects: keep their structure, suggest moving to the standard only through `structure_propose` where it clearly helps.

## Third round (2026-11-17)
- NATS request/reply vs gRPC per method: the model decides by project, gRPC by default.
- Realtime socket handshake uses the same JWT/JWKS check as the gateway: confirmed by the owner.

## Still open / Пока неясно
- Nothing open from the owner side; ask per project (database per service or schemas, queues needed, realtime needed).
