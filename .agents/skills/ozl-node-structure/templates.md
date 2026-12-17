# Templates / Шаблоны

Read with `read_skill` name `ozl-node-structure`, resource `templates.md`. TypeScript, ESM (`.js` extension in imports), PascalCase files. Rename to the domain at hand. Old-style references at the end.

## Gateway: `POST /methods/:method` multipart (`services/gateway/src/main.ts`)
```ts
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { readEnv, gatewayEnvSchema } from "@ozl/config";
import { MethodRegistry } from "./MethodRegistry.js";
import { authenticate } from "./Auth.js";
import { parseMultipart } from "./Multipart.js";

const env = readEnv(gatewayEnvSchema);
const app = Fastify({ logger: { level: env.LOG_LEVEL, redact: ["req.headers.authorization", "req.headers.cookie"] } });
app.addHook("onSend", async (_req, reply) => {                       // server identity headers
  reply.header("Server", env.SERVER_ID).header("X-Server-Tag", env.SERVER_TAG).header("X-Server-Name", env.SERVER_NAME);
});
await app.register(multipart, { limits: { fileSize: env.MAX_FILE_BYTES, files: 10 } });

app.route<{ Params: { method: string } }>({ method: ["GET", "POST"], url: "/methods/:method", handler: async (req, reply) => {   // GET and POST are the same
  const entry = MethodRegistry.resolve(req.params.method);          // "wall.comments.create" -> { service: "wall", category: "comments", method: "create", scopes, transport }
  const [service, ...rest] = req.params.method.split(".");
  const info = { ...serverInfo(env), service, category: rest.length > 1 ? rest[0] : undefined, method: rest[rest.length - 1] };
  if (!entry) return reply.send(envelope(info, fail("method_not_found")));
  if (entry.postOnly && req.method !== "POST") return reply.send(envelope(info, fail("post_required")));   // files, big payloads, secrets
  const auth = await authenticate(req, entry.scopes);
  if (!auth.ok) return reply.send(envelope(info, { ok: false, error: auth.error }));
  const params = req.isMultipart() ? await parseMultipart(req) : (req.body ?? {});   // ctx.params = { ...query, ...body }, body wins
  return reply.send(envelope(info, await entry.client.call({ method: req.params.method, params, auth: auth.context, requestId: req.id }, 3_000)));
} });

app.get("/health", async () => ({ ok: true }));
await app.listen({ port: env.APP_PORT, host: "0.0.0.0" });
```

## `MethodRegistry.ts`: static allowlist, fail-closed (first name part = service)
```ts
const methods = new Map<string, MethodEntry>([
  ["users.getUsers", { service: "users", scopes: ["users.read"] }],
  ["account.saveSettings", { service: "account", scopes: ["account.write"] }],
  ["wall.uploadPhoto", { service: "wall", scopes: ["wall.write"], postOnly: true }],
  ["wall.get", { service: "wall", scopes: ["wall.read"] }],
  ["wall.comments.create", { service: "wall", scopes: ["wall.write"] }],
]);
export const MethodRegistry = {
  resolve(name: string) { return /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/.test(name) ? methods.get(name) : undefined; }
};
```

## Service entry `services/<name>/src/main.ts`
```ts
import { readEnv, serviceEnvSchema } from "@ozl/config";
import { createDb, migrate } from "@ozl/db";
import { createCache } from "@ozl/cache";
import { createQueue } from "@ozl/queue";
import { connectBus } from "@ozl/bus";
import { startDomainService } from "@ozl/contracts";
import { createLogger } from "@ozl/observability";
import { Wall } from "./modules/Wall.js";
import { WallRepository } from "./repositories/Wall.repository.js";
import { WallApi } from "./api/Wall.js";
import { startOutboxWorker } from "./workers/Outbox.worker.js";

const env = readEnv(serviceEnvSchema);
const log = createLogger(env);
const db = createDb(env);
await migrate(db, { dir: new URL("../migrations", import.meta.url), schema: "wall" }); // mandatory, before anything starts
const cache = createCache(env);
const bus = await connectBus(env);
const queue = createQueue(env, "wall");

const wall = new Wall(new WallRepository(db), cache, queue, log);
const outbox = startOutboxWorker({ db, bus, log });
const server = await startDomainService({ service: "wall", handlers: { ...WallApi(wall) } });

const shutdown = async () => { await server.close(); await outbox.stop(); await queue.close(); await bus.close(); await cache.close(); await db.close(); };
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
process.on("unhandledRejection", (e) => log.error({ err: e }, "unhandled rejection"));
process.on("uncaughtException", (e) => { log.error({ err: e }, "uncaught exception"); process.exit(1); });
```

## Config (`@ozl/config`): zod, read once, fail fast
```ts
import { z } from "zod";
export const commonEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_PORT: z.coerce.number().int().min(1).max(65535),
  SERVICE_NAME: z.string().min(1),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  SERVER_ID: z.string().default("s1"),
  SERVER_TAG: z.string().default("ozl.project"),
  SERVER_NAME: z.string().default("Project Services"),
  APP_VERSION: z.string().optional(),
  DEDICATED_PROJECT_ID: z.string().optional(),
});
export const dbEnvSchema = z.object({
  DB_URL: z.string().url(),
  DB_READ_URL: z.string().url().optional(),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().default(15_000),
});
export function readEnv<T extends z.ZodType>(schema: T): z.output<T> {
  const r = schema.safeParse(process.env);
  if (!r.success) throw new Error(`Invalid configuration: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  return r.data;
}
```

## DB package: `@ozl/db` (`packages/db/src/index.ts` and `migrate.ts`)
```ts
import pg from "pg";
export interface Db {
  query<R>(sql: string, params?: unknown[]): Promise<R[]>;
  one<R>(sql: string, params?: unknown[]): Promise<R>;          // throws if not exactly one row
  maybeOne<R>(sql: string, params?: unknown[]): Promise<R | null>;
  tx<T>(fn: (t: Db) => Promise<T>): Promise<T>;                  // BEGIN / COMMIT / ROLLBACK
  read: Db;                                                       // replica when configured, else primary
  close(): Promise<void>;
}
export function createDb(env: DbEnv): Db { /* new pg.Pool({ connectionString, max, statement_timeout }), bigint stays string, slow-query log, pool state */ }
```
```ts
// migrate.ts: auto-migration, called from main.ts
export async function migrate(db: Db, opts: { dir: URL; schema: string }) {
  await db.tx(async (t) => {
    await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`migrate:${opts.schema}`]);  // one pod at a time
    await t.query(`CREATE SCHEMA IF NOT EXISTS ${opts.schema}`);
    await t.query(`CREATE TABLE IF NOT EXISTS ${opts.schema}.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Map((await t.query<{ name: string; checksum: string }>(`SELECT name, checksum FROM ${opts.schema}.schema_migrations`)).map((r) => [r.name, r.checksum]));
    for (const file of await listSqlFiles(opts.dir)) {                // sorted NNN_name.sql
      const checksum = sha256(file.sql);
      const done = applied.get(file.name);
      if (done) { if (done !== checksum) throw new Error(`Migration ${file.name} was changed after it was applied`); continue; }
      await t.query(file.sql);
      await t.query(`INSERT INTO ${opts.schema}.schema_migrations (name, checksum) VALUES ($1, $2)`, [file.name, checksum]);
    }
  });  // any error: exception, the service does not start
}
```
Files with `-- no-transaction` (for `CREATE INDEX CONCURRENTLY`) run outside `tx`, still under `pg_advisory_lock`. Migration example `migrations/001_wall_posts.sql`:
```sql
CREATE TABLE IF NOT EXISTS wall.posts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id    bigint NOT NULL,
  text        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_owner_created_idx ON wall.posts (owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS wall.outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, subject text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
```

## API handler `api/Wall.ts` (methods `wall.<method>`; `wall.comments.<method>` go to `api/Comments.ts`): thin (validate, access, call module)
```ts
import { z } from "zod";
import type { Wall } from "../../modules/Wall.js";
import { fail, ok, type Handler } from "@ozl/contracts";

const createInput = z.object({ owner_id: z.string().regex(/^\d+$/), text: z.string().trim().min(1).max(4000) });

export const WallApi = (wall: Wall): Record<string, Handler> => ({
  "wall.create": async (req) => {
    if (!req.auth) return fail("token_invalid");
    const input = createInput.safeParse(req.params);
    if (!input.success) return fail("incorrect_data", { fields: input.error.issues.map((i) => i.path.join(".")) });
    if (!(await wall.canWrite(req.auth, input.data.owner_id))) return fail("access_denied");
    return ok(await wall.create(input.data));
  },
});
```

## Module `modules/Wall.ts`: rules, transaction, cache, outbox; deps injected
```ts
export class Wall {
  constructor(private readonly repo: WallRepository, private readonly cache: Cache, private readonly queue: Queue, private readonly log: Logger) {}

  async create(input: { owner_id: string; text: string }) {
    const post = await this.repo.tx(async (r) => {
      const row = await r.insertPost(input.owner_id, input.text);
      await r.insertOutbox("wall.post.created", { id: row.id, owner_id: input.owner_id });   // same transaction
      return row;
    });
    await this.cache.del(`wall:feed:${input.owner_id}`);
    await this.queue.add("index-post", { id: post.id });                                       // retried by BullMQ
    return { id: post.id };
  }
}
```

## Repository `repositories/Wall.repository.ts`: SQL only
```ts
export class WallRepository {
  constructor(private readonly db: Db) {}
  tx<T>(fn: (r: WallRepository) => Promise<T>) { return this.db.tx((t) => fn(new WallRepository(t))); }
  insertPost(owner_id: string, text: string) {
    return this.db.one<{ id: string }>("INSERT INTO wall.posts (owner_id, text) VALUES ($1, $2) RETURNING id::text", [owner_id, text]);
  }
  insertOutbox(subject: string, payload: object) {
    return this.db.query("INSERT INTO wall.outbox (subject, payload) VALUES ($1, $2)", [subject, payload]);
  }
}
```

## Errors `errors.ts` and `@ozl/contracts`
```ts
export type Result<T> = { ok: true; response: T } | { ok: false; error: { name: string; message: string; details?: Record<string, unknown> } };
export const ok = <T>(response: T): Result<T> => ({ ok: true, response });
export const fail = (name: string, details?: Record<string, unknown>): Result<never> => ({ ok: false, error: { name, message: ERROR_TEXT[name] ?? name, ...(details ? { details } : {}) } });
```
Names are `snake_case` (`access_denied`, `incorrect_data`, `no_data`, `token_invalid`, `method_not_found`). Expected errors are returned, unexpected ones are logged with `requestId` and answered as `internal_error` without details.

## Envelope and server info (`@ozl/contracts`)
```ts
export const EResult = { Success: "success", Error: "error", Warning: "warning" } as const;

export const serverInfo = (env: ServerEnv) => ({
  about: env.SERVER_NAME,
  server: `${env.SERVER_TAG}/${env.DEDICATED_PROJECT_ID ? `d${env.DEDICATED_PROJECT_ID}` : env.SERVER_ID}`,
});

// internal Result { ok, response | error } -> public envelope; info never contains request params
export function envelope(info: Info, r: Result<unknown>) {
  return r.ok
    ? { info, status: EResult.Success, response: r.response }
    : { info, status: EResult.Error, error: r.error };
}
```
```ts
// Request context built by the gateway (owner's standard shape + additions); body wins over query, one answer only
export function createCtx(req: FastifyRequest, res: FastifyReply, parts: { body: Params; files: FilePart[] }, auth: AuthContext | null): Ctx {
  const [service, ...rest] = (req.params as { method: string }).method.split(".");
  const query = req.query as Params;
  const params = { ...query, ...parts.body };
  return {
    service: service!, category: rest.length > 1 ? rest[0]! : null, method: rest[rest.length - 1]!,
    params, get: query, post: parts.body, req, res,
    files: parts.files, auth, requestId: req.id, ip: clientIp(req),
    param: (n) => params[n], body: (n) => parts.body[n], query: (n) => query[n],
  };
}
```

## Middleware (gateway): auth, rate limit, request id
Cross-cutting only: `authenticate(req, scopes)` (JWT/JWKS, scopes, returns a sanitized `AuthContext`, raw token never forwarded), `@fastify/rate-limit` with Redis store, request id header. No domain decisions.

## Worker `workers/Index.worker.ts` (BullMQ) and consumer `events/Post.consumer.ts` (NATS)
```ts
export const startIndexWorker = (deps: Deps) => new Worker("wall", async (job) => {
  if (job.name === "index-post") await deps.search.index(job.data.id);      // idempotent
}, { connection: deps.redis, concurrency: 5, limiter: { max: 50, duration: 1000 } });
// Failed jobs: attempts 5, exponential backoff, kept for inspection.
```
```ts
await bus.consume({ stream: "events", durable: "search-wall", filter: "wall.post.created" }, async (msg) => {
  if (await dedupe.seen(msg.id)) return msg.ack();                           // idempotent consumer
  await search.index(msg.data.id); msg.ack();
});
```
Outbox publisher worker: loop claiming `published_at IS NULL` rows in bounded batches (`FOR UPDATE SKIP LOCKED`), publish to JetStream, mark published.

## Test `Wall.test.ts` (vitest, next to the file)
```ts
import { describe, expect, it, vi } from "vitest";
describe("wall.create", () => {
  it("refuses a request without auth", async () => {
    const handlers = WallApi({} as Wall);
    expect(await handlers["wall.create"]!({ params: {}, auth: null } as never)).toMatchObject({ ok: false, error: { name: "token_invalid" } });
  });
  it("refuses a foreign wall", async () => { /* canWrite -> false => access_denied, repo not called */ });
});
```
`*.int.test.ts` (testcontainers Postgres): applies all migrations to an empty database and checks the repository.

## Scripts (`package.json` of a service)
`dev` (`tsx watch src/main.ts`), `build` (`tsc -p tsconfig.json`), `start` (`node dist/main.js`), `typecheck`, `test` (`vitest run`), `test:int`. Root: `check` = typecheck + test across the workspace. There is no manual migrate script: migrations run at start.

## Old-style references (only to read existing code)
- `ozl.ozprotect.node` (style A): `api/<category>/<Category>.js` default-export object, camelCase methods, `api.Error('name')` + `common/ApiErrors.json`, `socket/<client|server|front|checker>/*.mjs`, `modules/*.js` with SQL inside, knex migrations, `node:test` in `tests/`.
- `node-back` (style B): `services/<name>/src/main.ts`, `<feature>.service.ts` class with injected pool, `{ ok:false, error:{ code, name, message } }`, `migrations/NNN_name.sql`, vitest next to code, MySQL.
