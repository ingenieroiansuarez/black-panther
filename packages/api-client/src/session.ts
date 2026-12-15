import type { ErrorCode, Me, SessionGrant, SignInMethod } from "@bp/contracts";
import { apiRoot, createRestApi, type SessionSource } from "./rest";
import { ApiError, type MockApi } from "./types";

/**
 * A customer app signed in to the production API (docs/19_M6_PLAN.md M6.6b): the sign-in screen's
 * calls, the signed-in client, and the event stream that tells views to refetch. The API's sign-in
 * provider decides what the screen offers (GET /auth/methods), so an app never shows a choice that
 * cannot work (ADR-028, ADR-029).
 */

/** A notice that something the signed-in user can see changed; refetch, the stream is not the record. */
export interface ApiChange {
  kind: "change" | "domain" | "hello";
  position?: number;
  topic?: string;
  aggregateType?: string;
  aggregateId?: string;
}

export type SignedInApi = MockApi & {
  /** The API origin, without /v1. */
  readonly baseUrl: string;
  readonly me: Me;
  /** Calls `onChange` for each change the user may see, and with `hello` after every (re)connect. */
  subscribe(actorId: string, onChange: (c: ApiChange) => void): () => void;
  /** Ends the session on the server; the app returns to sign-in either way. */
  signOut(): Promise<void>;
};

type Envelope<T> = {
  data?: T;
  error?: { code: ErrorCode; message: string; correlationId: string };
};

async function request<T>(
  f: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000
): Promise<{ status: number; data: T }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  let body: Envelope<T>;
  try {
    res = await f(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    body = text ? (JSON.parse(text) as Envelope<T>) : {};
  } catch {
    throw new ApiError("DEPENDENCY_UNAVAILABLE", "The API could not be reached", "client");
  } finally {
    clearTimeout(timer);
  }
  if (body.error) throw new ApiError(body.error.code, body.error.message, body.error.correlationId);
  if (!res.ok) throw new ApiError("DEPENDENCY_UNAVAILABLE", `The API answered ${res.status}`, "client");
  return { status: res.status, data: body.data as T };
}

const bound = (f?: typeof fetch) => f ?? fetch.bind(globalThis);

/** The ways to sign in this API offers now; empty when it has no provider configured. */
export async function listSignInMethods(baseUrl: string, f?: typeof fetch): Promise<SignInMethod[]> {
  return (await request<SignInMethod[]>(bound(f), `${apiRoot(baseUrl)}/auth/methods`)).data;
}

/**
 * Signs in with a demo account through the development provider, with the shared demo access code
 * when the API asks for one (`accessCodeRequired`, ADR-030).
 */
export async function signInWithDemoAccount(
  baseUrl: string,
  userId: string,
  opts: { accessCode?: string; fetch?: typeof fetch } = {}
): Promise<SessionGrant> {
  const { data } = await request<SessionGrant>(bound(opts.fetch), `${apiRoot(baseUrl)}/auth/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "dev",
      userId,
      ...(opts.accessCode ? { accessCode: opts.accessCode } : {}),
    }),
  });
  return data;
}

/** Who a stored token belongs to; AUTH_REQUIRED when it expired or was signed out. */
export async function whoAmI(baseUrl: string, token: string, f?: typeof fetch): Promise<Me> {
  return (
    await request<Me>(bound(f), `${apiRoot(baseUrl)}/me`, { headers: { authorization: `Bearer ${token}` } })
  ).data;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const canStream = () => typeof ReadableStream !== "undefined" && typeof TextDecoder !== "undefined";

/**
 * GET /events/stream read with fetch, because EventSource cannot send the bearer token. It reconnects
 * with growing pauses and resumes after the last position it saw. Where responses cannot be read as
 * a stream (React Native), it asks views to refetch every 15 seconds instead.
 */
export function streamChanges(opts: {
  baseUrl: string;
  token: string;
  onChange: (c: ApiChange) => void;
  /** The session stopped working (401): the stream stops. */
  onSignedOut: () => void;
  fetch?: typeof fetch;
}): () => void {
  const f = bound(opts.fetch);
  const base = apiRoot(opts.baseUrl);
  let stopped = false;
  let ctrl: AbortController | undefined;

  if (!canStream()) {
    const timer = setInterval(() => opts.onChange({ kind: "hello" }), 15_000);
    return () => clearInterval(timer);
  }

  let cursor: number | undefined;
  const frame = (raw: string) => {
    let event = "message";
    let data = "";
    for (const line of raw.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
      else if (line.startsWith("id:")) {
        const n = Number(line.slice(3).trim());
        if (Number.isSafeInteger(n)) cursor = n;
      }
    }
    if (event !== "hello" && event !== "change" && event !== "domain") return;
    let parsed: object = {};
    try {
      parsed = data ? (JSON.parse(data) as object) : {};
    } catch {
      /* a notice without a readable body still means "refetch" */
    }
    // The stream says where it starts, so a reconnect before any event resumes there, not at a new head.
    if (event === "hello" && cursor === undefined) {
      const at = (parsed as { cursor?: unknown }).cursor;
      if (typeof at === "number" && Number.isSafeInteger(at)) cursor = at;
    }
    opts.onChange({ ...parsed, kind: event });
  };

  void (async () => {
    let pause = 1_000;
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const res = await f(`${base}/events/stream${cursor !== undefined ? `?cursor=${cursor}` : ""}`, {
          headers: { authorization: `Bearer ${opts.token}`, accept: "text/event-stream" },
          signal: ctrl.signal,
        });
        if (res.status === 401) {
          stopped = true;
          opts.onSignedOut();
          return;
        }
        const reader = res.ok ? res.body?.getReader() : undefined;
        if (reader) {
          pause = 1_000;
          const decoder = new TextDecoder();
          let buf = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
            for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
              frame(buf.slice(0, i));
              buf = buf.slice(i + 2);
            }
          }
        }
      } catch {
        /* offline or closed: try again after a pause */
      }
      if (stopped) return;
      await sleep(pause);
      pause = Math.min(pause * 2, 15_000);
    }
  })();

  return () => {
    stopped = true;
    ctrl?.abort();
  };
}

/**
 * The customer client for a signed-in session. When the session stops working (expired, signed out
 * elsewhere, or the demo world reset), `onSignedOut` runs once and every later call fails with
 * AUTH_REQUIRED, so the app returns to sign-in instead of retrying a dead token.
 */
export function createSignedInApi(opts: {
  baseUrl: string;
  token: string;
  me: Me;
  onSignedOut: () => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): SignedInApi {
  const origin = apiRoot(opts.baseUrl).replace(/\/v1$/, "");
  let live = true;
  const end = () => {
    if (!live) return;
    live = false;
    opts.onSignedOut();
  };
  const sessions: SessionSource = {
    token: async () => {
      if (!live) throw new ApiError("AUTH_REQUIRED", "Signed out", "client");
      return opts.token;
    },
    forget: end,
  };
  const api = createRestApi({
    baseUrl: origin,
    customerActorId: opts.me.user.id,
    sessions,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
  });
  return Object.assign(api, {
    baseUrl: origin,
    me: opts.me,
    subscribe: (_actorId: string, onChange: (c: ApiChange) => void) =>
      streamChanges({
        baseUrl: origin,
        token: opts.token,
        onChange,
        onSignedOut: end,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      }),
    signOut: async () => {
      try {
        await request(bound(opts.fetch), `${apiRoot(origin)}/auth/session`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${opts.token}` },
        });
      } catch {
        /* already ended, or offline: the token is dropped here either way */
      }
      end();
    },
  });
}

/** The part of Web Storage used here; typed locally so the package builds without DOM types. */
interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const API_KEY = "bp.api";
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Which production API this app talks to, if any. `?api=http://localhost:4200` (local origins only,
 * so a link cannot send someone's sign-in to another server) switches a browser to the API and is
 * remembered; `?api=off`, or choosing a simulator with `?sim=`, switches back. Otherwise the
 * build-time default applies. Returns the API origin, or null for the simulator or in-app world.
 */
export function resolveApiUrl(buildDefault?: string | null): string | null {
  const storage = (() => {
    try {
      return (globalThis as { localStorage?: KeyValueStore }).localStorage;
    } catch {
      return undefined;
    }
  })();
  // Remembering is best effort: a full or blocked storage must not undo the choice in this URL.
  const remember = (value: string) => {
    try {
      storage?.setItem(API_KEY, value);
    } catch {
      /* the choice holds for this page load only */
    }
  };
  try {
    const q = new URLSearchParams((globalThis as { location?: { search: string } }).location?.search ?? "");
    const api = q.get("api");
    if (api === "off" || (api === null && q.get("sim"))) {
      remember("off");
      return null;
    }
    if (api) {
      const origin = new URL(api).origin;
      if (LOCAL.test(origin)) {
        remember(origin);
        return origin;
      }
    }
  } catch {
    /* malformed URL */
  }
  try {
    const saved = storage?.getItem(API_KEY);
    if (saved === "off") return null;
    if (saved && LOCAL.test(saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return buildDefault ? apiRoot(buildDefault).replace(/\/v1$/, "") : null;
}

export const isSignedInApi = (api: unknown): api is SignedInApi =>
  !!api && typeof (api as SignedInApi).signOut === "function" && !!(api as SignedInApi).me;
