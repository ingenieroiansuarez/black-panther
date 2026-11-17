import { ACTOR, ApiError, READ_METHODS, buildApi, type MockApi } from "@bp/api-client";
import type { ErrorCode } from "@bp/contracts";

export interface HttpApiOptions {
  /** simulator-api origin, e.g. http://localhost:4000 */
  baseUrl: string;
  simulationId?: string;
  /** Actor the customer facet signs in as (Customer A in the prototype). */
  customerActorId?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface SimChange {
  kind: "change" | "domain" | "hello";
  commandSeq?: number;
  generation?: number;
}

export type SharedApi = MockApi & {
  readonly baseUrl: string;
  readonly simulationId: string;
  /**
   * Notifies on every committed change in the shared world, so views refetch their projections.
   * Uses SSE when the platform has EventSource, otherwise polls the world state.
   */
  subscribe(actorId: string, onChange: (c: SimChange) => void): () => void;
};

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * HTTP client for simulator-api implementing the same MockApi interface as the in-process mock
 * (ADR-015/019), so screens do not change. Every state-changing call carries an Idempotency-Key;
 * a request that fails at the network layer is retried once with the same key, and the server
 * dedupes it, so a lost response never doubles a commitment.
 */
export function createHttpApi(opts: HttpApiOptions): SharedApi {
  const base = opts.baseUrl.replace(/\/$/, "");
  const simulationId = opts.simulationId ?? "default";
  const f = opts.fetch ?? fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 10_000;

  type Envelope = {
    data?: unknown;
    error?: { code: ErrorCode; message: string; correlationId: string; details?: Record<string, unknown> };
  };

  /**
   * One timed attempt, including reading the body: a connection that drops after the headers or a
   * body that stalls counts as a failed attempt, so it is retried with the same Idempotency-Key.
   */
  const attempt = async (headers: Record<string, string>, body: string): Promise<Envelope> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await f(`${base}/v1/rpc`, { method: "POST", headers, body, signal: ctrl.signal });
      return JSON.parse(await res.text()) as Envelope;
    } finally {
      clearTimeout(timer);
    }
  };

  const api = buildApi(async ({ actorId, facet, method, args }) => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-demo-actor": actorId,
      "x-simulation-id": simulationId,
    };
    if (!READ_METHODS.has(method)) headers["idempotency-key"] = newKey();
    // JSON turns a trailing `undefined` (an optional argument left out) into null, which the engine
    // would read as a value; drop them so the call means the same as in process.
    const sent = [...args];
    while (sent.length && sent[sent.length - 1] === undefined) sent.pop();
    const body = JSON.stringify({ facet, method, args: sent });
    let json: Envelope;
    try {
      json = await attempt(headers, body);
    } catch {
      try {
        json = await attempt(headers, body);
      } catch {
        throw new ApiError("DEPENDENCY_UNAVAILABLE", "The simulator could not be reached", "client");
      }
    }
    if (json.error)
      throw new ApiError(json.error.code, json.error.message, json.error.correlationId, json.error.details);
    return json.data;
  }, opts.customerActorId ?? ACTOR.customerA);

  const subscribe = (actorId: string, onChange: (c: SimChange) => void) => {
    const ES = (globalThis as { EventSource?: typeof EventSource }).EventSource;
    if (ES) {
      const src = new ES(
        `${base}/v1/events/stream?sim=${encodeURIComponent(simulationId)}&actor=${encodeURIComponent(actorId)}`
      );
      const relay = (kind: SimChange["kind"]) => (e: MessageEvent<string>) => {
        try {
          onChange({ kind, ...(JSON.parse(e.data) as object) });
        } catch {
          onChange({ kind });
        }
      };
      src.addEventListener("change", relay("change") as EventListener);
      // After a reconnect the server says hello again; refetch, the stream is not the record.
      src.addEventListener("hello", relay("hello") as EventListener);
      return () => src.close();
    }
    let last = -1;
    let gen = -1;
    let stopped = false;
    const poll = async () => {
      while (!stopped) {
        try {
          const r = await f(`${base}/v1/sim/state`, {
            headers: { "x-demo-actor": actorId, "x-simulation-id": simulationId },
          });
          const s = (
            (await r.json()) as { data?: { commandSeq: number; projectionSeq: number; generation: number } }
          ).data;
          // projectionSeq skips fault-only commits, matching the SSE stream.
          if (s && (s.projectionSeq !== last || s.generation !== gen)) {
            if (last !== -1) onChange({ kind: "change", commandSeq: s.commandSeq, generation: s.generation });
            last = s.projectionSeq;
            gen = s.generation;
          }
        } catch {
          /* offline: keep trying */
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    };
    void poll();
    return () => {
      stopped = true;
    };
  };

  return Object.assign(api, { baseUrl: base, simulationId, subscribe });
}

const SESSION_KEY = "bp.simApi";
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Which simulator this app talks to. `?sim=http://localhost:4000` (local origins only) switches a
 * browser to shared mode and is remembered by this app's origin, so a new tab or a typed URL stays on
 * the same world; `?sim=off` returns to the in-app world.
 * Otherwise the build-time default applies. Returns null for the in-app world.
 */
export function resolveSimUrl(buildDefault?: string | null): string | null {
  let fromQuery: string | null = null;
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? "").get("sim");
    if (q === "off") {
      globalThis.localStorage?.setItem(SESSION_KEY, "off");
      return null;
    }
    if (q) {
      const origin = new URL(q).origin;
      if (LOCAL.test(origin)) {
        fromQuery = origin;
        globalThis.localStorage?.setItem(SESSION_KEY, origin);
      }
    }
  } catch {
    /* malformed URL or no storage */
  }
  if (fromQuery) return fromQuery;
  try {
    const saved = globalThis.localStorage?.getItem(SESSION_KEY);
    if (saved === "off") return null;
    if (saved && LOCAL.test(saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return buildDefault ? buildDefault.replace(/\/$/, "") : null;
}

export const isSharedApi = (api: unknown): api is SharedApi =>
  !!api &&
  typeof (api as SharedApi).subscribe === "function" &&
  typeof (api as SharedApi).baseUrl === "string";

export interface ScenarioInfo {
  id: string;
  title: string;
  status: "AVAILABLE" | "PENDING";
  reason?: string;
}

export interface ScenarioRun {
  scenarioId: string;
  title: string;
  status: "PASSED" | "FAILED" | "PENDING";
  checks: { label: string; ok: boolean; detail?: string }[];
  replay?: { matchesLive: boolean };
}

async function control<T>(api: SharedApi, actorId: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${api.baseUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-demo-actor": actorId,
      "x-simulation-id": api.simulationId,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as {
    data?: T;
    error?: { code: ErrorCode; message: string; correlationId: string };
  };
  if (json.error) throw new ApiError(json.error.code, json.error.message, json.error.correlationId);
  return json.data as T;
}

/** The storyboard scenarios the shared simulator can run (docs/10 "Scenario runner"). */
export const listScenarios = (api: SharedApi, actorId: string) =>
  control<ScenarioInfo[]>(api, actorId, "/v1/sim/scenarios");

/** Resets the shared world to the scenario's seed and runs it; needs sim.control (Org Admin). */
export const runScenario = (api: SharedApi, actorId: string, id: string) =>
  control<ScenarioRun>(api, actorId, `/v1/sim/scenarios/${encodeURIComponent(id)}/run`, { seed: 1 });
