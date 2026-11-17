import { createHash } from "node:crypto";
import {
  ACTOR,
  ACTORS,
  METHODS_BY_FACET,
  READ_METHODS,
  createMockApi,
  isApiError,
  type MockEngine,
  type RpcFacet,
} from "@bp/api-client";
import type { AuditEvent, ErrorCode } from "@bp/contracts";
import { can } from "@bp/domain";
import type { CommandEntry, Store, WorldMeta } from "./store";

/** Default virtual start: 6 pm in San Diego, so demo deliveries and bookings look plausible. */
import { Tracer, flowOf } from "./trace";

export const DEFAULT_BASE_AT = "2026-11-06T02:00:00.000Z";

export interface CallResult {
  status: number;
  body:
    | { data: unknown }
    | { error: { code: ErrorCode; message: string; details?: unknown; correlationId: string } };
  replayed?: boolean;
  /** Echoed as `x-correlation-id` so a client can find the call's trace. */
  correlationId?: string;
}

export interface ResetOptions {
  seed?: number;
  scenarioId?: string | null;
  clockMode?: "wall" | "frozen";
  baseAt?: string;
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  AUTH_REQUIRED: 401,
  FORBIDDEN_SCOPE: 403,
  RESOURCE_NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  AVAILABILITY_CHANGED: 409,
  BOOKING_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  SUBSTITUTION_APPROVAL_REQUIRED: 409,
  PAYMENT_SIMULATED_DECLINE: 402,
  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
};
/** Transient failures are never remembered under an idempotency key, so a retry can succeed. */
const TRANSIENT: readonly ErrorCode[] = ["DEPENDENCY_UNAVAILABLE", "RATE_LIMITED"];

export const errorBody = (
  code: ErrorCode,
  message: string,
  correlationId: string,
  details?: unknown
): CallResult => ({
  status: STATUS[code] ?? 500,
  body: { error: { code, message, correlationId, ...(details ? { details } : {}) } },
});

/** Calls one allowlisted engine method. The facet/method pair was validated by the caller. */
export async function dispatch(
  engine: MockEngine,
  actorId: string,
  facet: RpcFacet,
  method: string,
  args: unknown[]
) {
  const target: Record<string, unknown> =
    facet === "customer"
      ? (engine as unknown as Record<string, unknown>)
      : facet === "customer.sim"
        ? (engine.sim as unknown as Record<string, unknown>)
        : facet === "ops"
          ? (engine.ops(actorId) as unknown as Record<string, unknown>)
          : (engine.ops(actorId).sim as unknown as Record<string, unknown>);
  const fn = target[method] as (...a: unknown[]) => Promise<unknown>;
  return fn(...args);
}

/** Domain state with nondeterministic trace ids removed, hashed for replay parity (docs/10). */
export function stateHash(stateJson: string): string {
  const s = JSON.parse(stateJson) as { audit: AuditEvent[] };
  const stable = { ...s, audit: s.audit.map(({ correlationId: _c, ...rest }) => rest) };
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

type Listener = (
  e: { kind: "change"; commandSeq: number; generation: number } | { kind: "domain"; event: AuditEvent }
) => void;

/**
 * One simulation namespace (`simulationId`): a single deterministic engine, its durable command
 * log, idempotency records and subscribers. Calls run one at a time, so the log order is the
 * commit order and replay reproduces the same state.
 */
export class World {
  meta: WorldMeta;
  private engine!: MockEngine;
  private log: CommandEntry[] = [];
  private current = new Date(DEFAULT_BASE_AT);
  private queue: Promise<unknown> = Promise.resolve();
  private auditSeq = 0;
  /**
   * Command sequence of the last commit that changed what a view could show. Arming a fault or a
   * read that consumed one changes nothing visible, so it does not notify: a notice would make every
   * open app refetch in the background and use up the fault meant for the next real action.
   */
  private projectionSeq = 0;
  private listeners = new Set<Listener>();
  /** Structured JSON logs go to stdout only when SIM_TRACE_LOG=1; spans are always kept in memory. */
  private callSeq = 0;
  private tracer = new Tracer(process.env.SIM_TRACE_LOG === "1" ? (line) => console.log(line) : undefined);

  constructor(
    private store: Store,
    simulationId: string,
    private wallNow: () => number = Date.now
  ) {
    const saved = store.loadWorld(simulationId);
    if (saved) {
      this.meta = saved.meta;
      this.engine = this.makeEngine(saved.state);
      this.log = store.loadCommands(simulationId, saved.meta.generation);
      this.auditSeq = this.audit().at(-1)?.sequence ?? 0;
      this.projectionSeq = this.log.length;
    } else {
      this.meta = this.freshMeta(simulationId, { seed: 1 }, 0);
      this.engine = this.makeEngine(null);
      store.saveWorld(this.meta, this.engine.exportState());
    }
  }

  private freshMeta(simulationId: string, o: ResetOptions, generation: number): WorldMeta {
    return {
      simulationId,
      seed: o.seed ?? 1,
      generation,
      scenarioId: o.scenarioId ?? null,
      clockMode: o.clockMode ?? "wall",
      baseAt: o.baseAt ?? DEFAULT_BASE_AT,
      resetWall: this.wallNow(),
    };
  }

  private makeEngine(state: string | null) {
    return createMockApi({
      seed: this.meta.seed,
      now: () => this.current,
      storage: state ? { load: () => state, save: () => undefined } : undefined,
    });
  }

  /** Base time plus wall time since reset ("wall"), or the base alone ("frozen"); the sim offset is added by the engine. */
  private tick(): Date {
    const elapsed = this.meta.clockMode === "wall" ? this.wallNow() - this.meta.resetWall : 0;
    return new Date(Date.parse(this.meta.baseAt) + elapsed);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  audit(): AuditEvent[] {
    return (JSON.parse(this.engine.exportState()) as { audit: AuditEvent[] }).audit;
  }

  eventsAfter(cursor: number, limit = 500): AuditEvent[] {
    return this.audit()
      .filter((e) => e.sequence > cursor)
      .slice(0, limit);
  }

  state() {
    const raw = this.engine.exportState();
    const s = JSON.parse(raw) as {
      orders: object;
      deliveries: object;
      bookings: object;
      clockOffsetMinutes: number;
      faults: string[];
    };
    return {
      ...this.meta,
      commandSeq: this.log.length,
      projectionSeq: this.projectionSeq,
      auditSeq: this.auditSeq,
      virtualNow: new Date(this.tick().getTime() + s.clockOffsetMinutes * 60_000).toISOString(),
      clockOffsetMinutes: s.clockOffsetMinutes,
      pendingFaults: s.faults,
      counts: {
        orders: Object.keys(s.orders).length,
        deliveries: Object.keys(s.deliveries).length,
        bookings: Object.keys(s.bookings).length,
      },
      stateHash: stateHash(raw),
    };
  }

  commands(): readonly CommandEntry[] {
    return this.log;
  }

  /** Starts a new generation: fresh seeded state, empty log, no idempotency records. */
  reset(o: ResetOptions = {}) {
    return this.serial(async () => {
      this.meta = this.freshMeta(
        this.meta.simulationId,
        { seed: o.seed ?? this.meta.seed, ...o },
        this.meta.generation + 1
      );
      this.engine = this.makeEngine(null);
      this.log = [];
      this.auditSeq = 0;
      this.projectionSeq = 0;
      this.store.saveWorld(this.meta, this.engine.exportState());
      this.emit({ kind: "change", commandSeq: 0, generation: this.meta.generation });
    });
  }

  private emit(e: Parameters<Listener>[0]) {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken subscriber must not break the world */
      }
    }
  }

  /**
   * Runs one call as `actorId`. Authorization lives in the engine (ops) or here (customer facet,
   * which only Customer A may use). State-changing calls are logged with the time the engine saw;
   * reads are logged only when they consume a pending fault, which is the one way a read changes state.
   */
  call(
    actorId: string,
    facet: RpcFacet,
    method: string,
    args: unknown[],
    idempotencyKey?: string
  ): Promise<CallResult> {
    return this.serial(() =>
      this.traced(actorId, facet, method, (corr) =>
        this.run(corr, actorId, facet, method, args, idempotencyKey)
      )
    );
  }

  /** Wraps one call in a trace span (trace.ts). Runs inside the world's serial queue. */
  private async traced(
    actorId: string,
    facet: RpcFacet,
    method: string,
    run: (correlationId: string) => Promise<CallResult>
  ): Promise<CallResult> {
    const t0 = performance.now();
    // One id per call, reads included: it names the span, the response header and any error envelope.
    const traceId = `sim-${this.meta.generation}-${++this.callSeq}`;
    const before = this.audit().at(-1)?.sequence ?? 0;
    const result = await run(traceId);
    const added = result.replayed ? [] : this.eventsAfter(before);
    // A caller-chosen method name never reaches telemetry unless it is on the allowlist.
    const known = Object.hasOwn(METHODS_BY_FACET, facet) && METHODS_BY_FACET[facet].includes(method);
    this.tracer.record({
      traceId,
      name: known ? `${facet}.${method}` : `${facet}.(unknown)`,
      flow: known ? flowOf(method) : "other",
      actorRole: ACTORS.find((a) => a.id === actorId)?.role ?? "UNKNOWN",
      simulationId: this.meta.simulationId,
      generation: this.meta.generation,
      startedAt: new Date(this.wallNow()).toISOString(),
      durationMs: Math.round((performance.now() - t0) * 10) / 10,
      outcome: "error" in result.body ? result.body.error.code : "OK",
      replayed: !!result.replayed,
      journal: added.length
        ? { from: added[0]!.sequence, to: added.at(-1)!.sequence, types: added.map((e) => e.eventType) }
        : null,
    });
    return { ...result, correlationId: traceId };
  }

  traces(limit?: number) {
    return this.tracer.recent(limit);
  }

  metrics() {
    return this.tracer.metrics();
  }

  private async run(
    corr: string,
    actorId: string,
    facet: RpcFacet,
    method: string,
    args: unknown[],
    idempotencyKey?: string
  ): Promise<CallResult> {
    {
      const actor = ACTORS.find((a) => a.id === actorId);
      if (!actor) return errorBody("AUTH_REQUIRED", "Unknown demo actor", corr);
      if (!Object.hasOwn(METHODS_BY_FACET, facet) || !METHODS_BY_FACET[facet].includes(method))
        return errorBody("RESOURCE_NOT_FOUND", "Unknown method", corr);
      if ((facet === "customer" || facet === "customer.sim") && actor.role !== "CUSTOMER")
        return errorBody("FORBIDDEN_SCOPE", "Customer endpoints act as the signed-in customer only", corr);
      // In a shared world the simulation belongs to the Org Admin (docs/12, docs/17). A customer app
      // keeps these controls only for its private in-app world. Reading the clock changes nothing, and
      // the apps need it to check a chosen date against the world's time.
      if (facet === "customer.sim" && method !== "clock")
        return errorBody("FORBIDDEN_SCOPE", "Simulation control only", corr);

      const isRead = READ_METHODS.has(method);
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([actorId, facet, method, args]))
        .digest("hex");
      if (idempotencyKey && !isRead) {
        const prior = this.store.findIdempotent(this.meta.simulationId, this.meta.generation, idempotencyKey);
        if (prior) {
          if (prior.fingerprint !== fingerprint)
            return errorBody(
              "IDEMPOTENCY_CONFLICT",
              "This Idempotency-Key was used for a different request",
              corr
            );
          return { status: prior.status, body: JSON.parse(prior.body) as CallResult["body"], replayed: true };
        }
      }

      // Resets go through the world so the log, idempotency records and generation restart too.
      if (method === "reset") {
        if (facet === "ops.sim" && !can(actor, "sim.control"))
          return errorBody("FORBIDDEN_SCOPE", "Simulation control only", corr);
        queueMicrotask(() => void this.reset({ seed: this.meta.seed, clockMode: this.meta.clockMode }));
        return { status: 200, body: { data: null } };
      }

      const faultsBefore = (JSON.parse(this.engine.exportState()) as { faults: string[] }).faults.length;
      this.current = this.tick();
      let result: CallResult;
      try {
        result = {
          status: 200,
          body: { data: (await dispatch(this.engine, actorId, facet, method, args)) ?? null },
        };
      } catch (e) {
        result = isApiError(e)
          ? errorBody(e.code as ErrorCode, e.message, corr, e.details)
          : // Anything but a domain error is a malformed request; its internals are never echoed.
            errorBody("VALIDATION_FAILED", "The request arguments are not valid for this method", corr);
      }
      const state = this.engine.exportState();
      const faultsAfter = (JSON.parse(state) as { faults: string[] }).faults.length;
      if (isRead && faultsAfter === faultsBefore) return result;

      const entry: CommandEntry = {
        seq: this.log.length + 1,
        at: this.current.toISOString(),
        actorId,
        facet,
        method,
        args,
        outcome: "error" in result.body ? result.body.error.code : "OK",
      };
      const code = "error" in result.body ? result.body.error.code : null;
      const remember = idempotencyKey && !isRead && !(code && TRANSIENT.includes(code));
      this.store.commit(
        this.meta,
        entry,
        state,
        remember
          ? { key: idempotencyKey, fingerprint, status: result.status, body: JSON.stringify(result.body) }
          : undefined
      );
      this.log.push(entry);
      for (const ev of this.eventsAfter(this.auditSeq)) {
        this.auditSeq = ev.sequence;
        this.emit({ kind: "domain", event: ev });
      }
      if (!isRead && method !== "injectFault") {
        this.projectionSeq = entry.seq;
        this.emit({ kind: "change", commandSeq: entry.seq, generation: this.meta.generation });
      }
      return result;
    }
  }

  /**
   * Rebuilds the state from the seed by re-running the logged commands at their recorded times
   * (docs/10 "Determinism"). Returns both hashes so callers can prove parity.
   */
  async replay(untilCommand?: number) {
    const entries = this.log.slice(0, untilCommand ?? this.log.length);
    let at = new Date(this.meta.baseAt);
    const engine = createMockApi({ seed: this.meta.seed, now: () => at });
    for (const c of entries) {
      at = new Date(c.at);
      try {
        await dispatch(engine, c.actorId, c.facet, c.method, c.args);
      } catch {
        // Failed commands are logged like any other, whether the domain or the input refused them:
        // a failed command rolls back, so replay just moves on, as the live world did.
      }
    }
    const replayHash = stateHash(engine.exportState());
    const liveHash = stateHash(this.engine.exportState());
    return {
      replayedCommands: entries.length,
      totalCommands: this.log.length,
      stateHash: replayHash,
      liveStateHash: liveHash,
      matchesLive: entries.length === this.log.length ? replayHash === liveHash : null,
    };
  }
}

export const SIM_ADMIN = ACTOR.orgAdmin;
