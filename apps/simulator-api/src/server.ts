import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ACTOR, ACTORS, ApiError, buildApi, METHODS_BY_FACET, type RpcFacet } from "@bp/api-client";
import type { ErrorCode } from "@bp/contracts";
import { can } from "@bp/domain";
import { SCENARIOS } from "./scenarios";
import { Store } from "./store";
import { World, errorBody, type CallResult } from "./world";

export interface SimServerOptions {
  dbPath?: string;
  /** Allowed browser origins; defaults to any http(s)://localhost or 127.0.0.1 port. */
  allowOrigin?: (origin: string) => boolean;
  wallNow?: () => number;
}

const SIM_ID = /^[a-z0-9-]{1,40}$/;
const MAX_BODY = 1_000_000;
/** Past this an oversized upload is cut off; below it, it's read and dropped so the client hears why. */
const MAX_DRAIN = 8_000_000;
/** Deepest nesting any RPC argument needs (an event draft is about four levels). */
const MAX_ARG_DEPTH = 12;

/** A client error whose message is safe to echo; any other failure answers with a generic message. */
class BadRequest extends Error {
  constructor(
    message: string,
    readonly closeConnection = false
  ) {
    super(message);
  }
}

function depthOf(v: unknown, limit: number, depth = 0): number {
  if (depth > limit || v === null || typeof v !== "object") return depth;
  let max = depth;
  for (const child of Object.values(v)) {
    max = Math.max(max, depthOf(child, limit, depth + 1));
    if (max > limit) break;
  }
  return max;
}

/** The simulator is a development and test tool (docs/10); it must never serve real traffic. */
export function assertNotProduction(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV === "production")
    throw new Error("simulator-api is a development and test tool and never runs in production.");
}
const localOrigin = (o: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

/** Loopback client over one world: scenario steps go through the same path as HTTP calls. */
export function worldClient(world: World) {
  return buildApi(async ({ actorId, facet, method, args }) => {
    const r = await world.call(actorId, facet, method, args);
    if ("error" in r.body)
      throw new ApiError(
        r.body.error.code,
        r.body.error.message,
        r.body.error.correlationId,
        r.body.error.details as Record<string, unknown>
      );
    return r.body.data;
  }, ACTOR.customerA);
}

/** Runs a docs/10 scenario on a freshly reset world with a frozen clock, so results are reproducible. */
export async function runScenario(world: World, id: string, seed = 1) {
  const def = SCENARIOS.find((s) => s.id === id);
  if (!def) return null;
  if (!def.run)
    return { scenarioId: id, title: def.title, status: "PENDING" as const, reason: def.pending, checks: [] };
  await world.reset({ seed, scenarioId: id, clockMode: "frozen" });
  let checks;
  try {
    checks = await def.run(worldClient(world));
  } catch (e) {
    checks = [
      { label: "scenario ran to the end", ok: false, detail: e instanceof Error ? e.message : String(e) },
    ];
  }
  const replay = await world.replay();
  return {
    scenarioId: id,
    title: def.title,
    status: checks.every((c) => c.ok) && replay.matchesLive ? ("PASSED" as const) : ("FAILED" as const),
    checks,
    replay,
    state: world.state(),
  };
}

/**
 * simulator-api (docs/10): shared simulated worlds over HTTP + SSE. Dev/test only; it refuses to
 * start in production. Identity is a demo actor id in `X-Demo-Actor`; every command is authorized
 * server-side by the engine for that actor.
 */
export function createSimServer(opts: SimServerOptions = {}): {
  server: Server;
  store: Store;
  world: (id: string) => World;
} {
  assertNotProduction();
  const store = new Store(opts.dbPath ?? ":memory:");
  const worlds = new Map<string, World>();
  const worldFor = (id: string) => {
    let w = worlds.get(id);
    if (!w) {
      w = new World(store, id, opts.wallNow);
      worlds.set(id, w);
    }
    return w;
  };
  const allow = opts.allowOrigin ?? localOrigin;

  const send = (res: ServerResponse, r: CallResult) => {
    res.writeHead(r.status, {
      "content-type": "application/json",
      ...(r.replayed ? { "idempotent-replayed": "true" } : {}),
      ...(r.correlationId ? { "x-correlation-id": r.correlationId } : {}),
    });
    res.end(JSON.stringify(r.body));
  };
  const ok = (res: ServerResponse, data: unknown) => send(res, { status: 200, body: { data } });
  const err = (res: ServerResponse, code: ErrorCode, message: string) =>
    send(res, errorBody(code, message, "sim-http"));

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    // Answering while the client is still sending can reset the connection before it reads the
    // answer, so an oversized body is read and dropped first. The connection closes afterwards.
    const tooLarge = new BadRequest("Body too large", true);
    if (Number(req.headers["content-length"] ?? 0) > MAX_DRAIN) throw tooLarge;
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_DRAIN) break;
      if (size <= MAX_BODY) chunks.push(c as Buffer);
    }
    if (size > MAX_BODY) throw tooLarge;
    if (!chunks.length) return {};
    let v: unknown;
    try {
      v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new BadRequest("Body must be valid JSON");
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadRequest("Body must be a JSON object");
    return v as Record<string, unknown>;
  }

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && allow(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
      res.setHeader(
        "access-control-allow-headers",
        "content-type, idempotency-key, x-demo-actor, x-simulation-id, x-correlation-id"
      );
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-expose-headers", "idempotent-replayed, x-correlation-id");
    }
    if (req.method === "OPTIONS") return void res.writeHead(204).end();

    const url = new URL(req.url ?? "/", "http://sim.local");
    const simId =
      (req.headers["x-simulation-id"] as string | undefined) ?? url.searchParams.get("sim") ?? "default";
    if (!SIM_ID.test(simId)) return err(res, "VALIDATION_FAILED", "Invalid simulation id");
    const actorId =
      (req.headers["x-demo-actor"] as string | undefined) ?? url.searchParams.get("actor") ?? "";
    const actor = ACTORS.find((a) => a.id === actorId);
    const world = worldFor(simId);
    const path = url.pathname;

    try {
      if (req.method === "GET" && path === "/v1/health") return ok(res, { ok: true });
      if (req.method === "GET" && path === "/v1/sim/scenarios")
        return ok(
          res,
          SCENARIOS.map((s) => ({
            id: s.id,
            title: s.title,
            status: s.run ? "AVAILABLE" : "PENDING",
            reason: s.pending,
          }))
        );

      if (!actor) return err(res, "AUTH_REQUIRED", "Send a demo actor id in X-Demo-Actor");

      if (req.method === "POST" && path === "/v1/rpc") {
        const body = await readJson(req);
        const facet = body.facet as RpcFacet;
        const method = body.method;
        const args = body.args ?? [];
        if (
          typeof method !== "string" ||
          typeof facet !== "string" ||
          !Object.hasOwn(METHODS_BY_FACET, facet) ||
          !Array.isArray(args) ||
          args.length > 6
        )
          return err(res, "VALIDATION_FAILED", "Expected { facet, method, args[] }");
        if (depthOf(args, MAX_ARG_DEPTH) > MAX_ARG_DEPTH)
          return err(res, "VALIDATION_FAILED", "Arguments are nested too deeply");
        const key = req.headers["idempotency-key"];
        if (key !== undefined && (typeof key !== "string" || key.length > 120))
          return err(res, "VALIDATION_FAILED", "Invalid Idempotency-Key");
        return send(res, await world.call(actor.id, facet, method, args, key));
      }

      if (req.method === "GET" && path === "/v1/events/stream")
        return stream(
          req,
          res,
          world,
          actor.id,
          Number(url.searchParams.get("cursor") ?? req.headers["last-event-id"] ?? 0)
        );

      // Simulation control (docs/10 "Control API"): Org Admin only (sim.control).
      if (path.startsWith("/v1/sim/")) {
        const control = can(actor, "sim.control");
        if (req.method === "GET" && path === "/v1/sim/state") return ok(res, world.state());
        if (req.method === "GET" && path === "/v1/sim/events") {
          if (!can(actor, "audit.read")) return err(res, "FORBIDDEN_SCOPE", "Event journal needs audit.read");
          const cursor = Number(url.searchParams.get("cursor") ?? 0);
          const limit = Math.min(Number(url.searchParams.get("limit") ?? 200), 500);
          const events = world.eventsAfter(
            Number.isFinite(cursor) ? cursor : 0,
            Number.isFinite(limit) ? limit : 200
          );
          return ok(res, { events, nextCursor: events.at(-1)?.sequence ?? cursor });
        }
        if (req.method === "GET" && (path === "/v1/sim/traces" || path === "/v1/sim/metrics")) {
          if (!can(actor, "audit.read")) return err(res, "FORBIDDEN_SCOPE", "Traces need audit.read");
          if (path === "/v1/sim/metrics") return ok(res, world.metrics());
          const limit = Number(url.searchParams.get("limit") ?? 100);
          return ok(res, world.traces(Number.isInteger(limit) ? limit : 100));
        }
        if (!control) return err(res, "FORBIDDEN_SCOPE", "Simulation control only");
        const body = req.method === "POST" ? await readJson(req) : {};
        if (req.method === "POST" && path === "/v1/sim/reset") {
          const seed = body.seed === undefined ? 1 : Number(body.seed);
          if (!Number.isInteger(seed) || seed < 1 || seed > 1_000_000)
            return err(res, "VALIDATION_FAILED", "seed must be an integer from 1 to 1000000");
          if (typeof body.scenarioId === "string") {
            const r = await runScenario(world, body.scenarioId, seed);
            return r ? ok(res, r) : err(res, "RESOURCE_NOT_FOUND", "Unknown scenario");
          }
          const clockMode = body.clockMode === "frozen" ? "frozen" : "wall";
          await world.reset({ seed, clockMode });
          return ok(res, world.state());
        }
        const scenario = /^\/v1\/sim\/scenarios\/([A-Z0-9-]{1,20})\/run$/.exec(path);
        if (req.method === "POST" && scenario) {
          const seed = body.seed === undefined ? 1 : Number(body.seed);
          if (!Number.isInteger(seed) || seed < 1 || seed > 1_000_000)
            return err(res, "VALIDATION_FAILED", "seed must be an integer from 1 to 1000000");
          const r = await runScenario(world, scenario[1]!, seed);
          return r ? ok(res, r) : err(res, "RESOURCE_NOT_FOUND", "Unknown scenario");
        }
        if (req.method === "POST" && path === "/v1/sim/clock/advance") {
          const minutes = Number(body.minutes);
          if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60)
            return err(res, "VALIDATION_FAILED", "minutes must be 1..10080");
          return send(res, await world.call(actor.id, "ops.sim", "advanceClock", [minutes]));
        }
        if (req.method === "POST" && path === "/v1/sim/faults") {
          if (body.kind !== "NEXT_REQUEST_TIMEOUT" && body.kind !== "STOCK_DROP")
            return err(res, "VALIDATION_FAILED", "Unknown fault kind");
          return send(res, await world.call(actor.id, "ops.sim", "injectFault", [body.kind]));
        }
        if (req.method === "POST" && path === "/v1/sim/replay") {
          const until = body.untilCommand === undefined ? undefined : Number(body.untilCommand);
          if (until !== undefined && (!Number.isInteger(until) || until < 0))
            return err(res, "VALIDATION_FAILED", "untilCommand must be a non-negative integer");
          return ok(res, await world.replay(until));
        }
        if (req.method === "GET" && path === "/v1/sim/commands") return ok(res, world.commands());
      }
      return err(res, "RESOURCE_NOT_FOUND", "No such endpoint");
    } catch (e) {
      if (e instanceof BadRequest && e.closeConnection) res.setHeader("connection", "close");
      return err(res, "VALIDATION_FAILED", e instanceof BadRequest ? e.message : "Bad request");
    }
  });

  /**
   * SSE stream (docs/06 "Events and subscriptions"). Roles with audit.read get domain events;
   * everyone gets bare change notices, so no actor learns about another tenant's records. After a
   * reconnect, clients refetch their projections; the stream is never the system of record.
   */
  function stream(req: IncomingMessage, res: ServerResponse, world: World, actorId: string, cursor: number) {
    const actor = ACTORS.find((a) => a.id === actorId)!;
    const journal = can(actor, "audit.read");
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const write = (event: string, data: unknown, id?: number) =>
      res.write(`${id !== undefined ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    write("hello", { generation: world.meta.generation, commandSeq: world.commands().length });
    if (journal && Number.isFinite(cursor))
      for (const e of world.eventsAfter(cursor)) write("domain", e, e.sequence);
    const off = world.subscribe((e) => {
      if (e.kind === "change") write("change", { commandSeq: e.commandSeq, generation: e.generation });
      else if (journal) write("domain", e.event, e.event.sequence);
    });
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.on("close", () => {
      clearInterval(ping);
      off();
    });
  }

  return { server, store, world: worldFor };
}
