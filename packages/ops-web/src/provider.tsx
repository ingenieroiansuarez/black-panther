"use client";

import {
  ACTOR,
  ACTORS,
  createMockApi,
  createRestApi,
  createSignedInApi,
  isApiError,
  isSignedInApi,
  listSignInMethods,
  resolveApiUrl,
  whoAmI,
  type MockApi,
  type OpsApi,
  type SignedInApi,
} from "@bp/api-client";
import { createHttpApi, isSharedApi, resolveSimUrl } from "@bp/simulator-sdk";
import type { Actor, Me } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
  formatMoney,
  isLocale,
  type Locale,
  type MessageKey,
  type Translate,
} from "@bp/i18n";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface OpsState {
  api: MockApi;
  actor: Actor;
  /** Demo actors this portal may act as (the switcher only offers these). */
  actors: Actor[];
  setActorId: (id: string) => void;
  ops: OpsApi;
  /** Simulation operator: the developer console acts with sim.control rights, clearly labelled. */
  sim: OpsApi;
  /** simulator-api origin when this portal uses the shared world, else null. */
  /** The shared simulator's URL, null in in-app mode, undefined until hydrated (the server cannot know it). */
  sharedUrl: string | null | undefined;
  /** Who is signed in to the API; null on the simulator or in-app world, where the switcher picks a demo actor. */
  account: { name: string } | null;
  /** Ends the API session and returns to sign-in. */
  signOut: () => Promise<void>;
  /** The world the simulation console's "other actors" step acts in. */
  simWorld: MockApi;
  /** Whether the simulation console is offered: always in the simulator and in-app worlds; on the API only with the development sign-in, which production refuses. */
  simAvailable: boolean;
  /** False until the saved actor and language are restored, so no query runs as the wrong actor. */
  ready: boolean;
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  money: (minor: number) => string;
  dateTime: (iso: string) => string;
  errorText: (e: unknown) => string;
  /** Bumped after any mutation so every view refetches the authoritative state. */
  tick: number;
  refresh: () => void;
  toast: string | null;
  showToast: (m: string) => void;
}

const Ctx = createContext<OpsState | null>(null);

const apis = new Map<string, MockApi>();
/**
 * The portal's world: the shared simulator-api when one is configured (ADR-019), otherwise an
 * in-browser world persisted to sessionStorage for demo continuity only (ADR-017).
 */
export function getOpsApi(storageKey: string, simUrl: string | null = null, latencyMs = 150): MockApi {
  const cacheKey = simUrl ? `http:${simUrl}` : storageKey;
  let api = apis.get(cacheKey);
  if (!api && simUrl) {
    api = createHttpApi({ baseUrl: simUrl });
    apis.set(cacheKey, api);
  }
  if (!api) {
    api = createMockApi({
      seed: 1,
      latencyMs,
      storage: {
        load: () => {
          try {
            return sessionStorage.getItem(storageKey);
          } catch {
            return null;
          }
        },
        save: (v) => {
          try {
            sessionStorage.setItem(storageKey, v);
          } catch {
            /* storage unavailable */
          }
        },
      },
    });
    apis.set(cacheKey, api);
  }
  return api;
}

export interface OpsProviderProps {
  storageKey: string;
  actorIds: string[];
  children: ReactNode;
  /** Injected world for tests. */
  api?: MockApi;
  /** Build-time simulator-api URL (NEXT_PUBLIC_SIM_API_URL); `?sim=` can override it per tab. */
  simUrl?: string | null;
  /** Build-time production API URL (NEXT_PUBLIC_API_URL); `?api=` can override it per browser. */
  apiUrl?: string | null;
  /** Shown before an API session exists (the portal's sign-in screen). */
  signIn?: (p: {
    baseUrl: string;
    ended: boolean;
    onSignedIn: (token: string, me: Me, accessCode?: string) => void;
  }) => ReactNode;
}

/** The chosen language survives reloads and opened links, like the customer app (same key). */
const LOCALE_KEY = "bp.locale";

/**
 * Chooses the portal's backend (docs/19_M6_PLAN.md M6.6c): the production API when NEXT_PUBLIC_API_URL
 * or a local `?api=` names one, behind the portal's sign-in; otherwise the shared simulator or the
 * in-app world with the demo actor switcher, as before.
 */
export function OpsProvider(props: OpsProviderProps) {
  const { api: injected, apiUrl: buildApi = null, signIn } = props;
  const [apiUrl, setApiUrl] = useState<string | null | undefined>(
    injected || !signIn ? null : buildApi ? undefined : null
  );
  useEffect(() => {
    if (!injected && signIn) setApiUrl(resolveApiUrl(buildApi));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only whether a sign-in exists matters
  }, [injected, !!signIn, buildApi]);
  if (apiUrl === undefined) return <div aria-busy="true" data-testid="app-starting" />;
  if (apiUrl && signIn)
    return (
      <OpsApiSession baseUrl={apiUrl} signIn={signIn}>
        {props.children}
      </OpsApiSession>
    );
  return <LocalOps {...props} />;
}

const SESSION_KEY = "bp.api.session";
/**
 * The saved session for this API. A public demo's shared access code (ADR-030) is kept beside it, so
 * the simulation console can sign the demo actors in after a reload; it is the same for everyone and
 * unlocks only the fictional demo accounts.
 */
type Saved = { baseUrl: string; token: string; accessCode?: string };
const loadSession = (baseUrl: string): Saved | null => {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as Saved | null;
    return s?.baseUrl === baseUrl ? s : null;
  } catch {
    return null;
  }
};
const saveSession = (s: Saved | null) => {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: the session lasts until reload */
  }
};

type SessionState =
  { kind: "checking" } | { kind: "signedOut"; ended: boolean } | { kind: "signedIn"; api: SignedInApi };

/** Holds the API session: resumes a saved one, shows sign-in without one, and returns there when it ends. */
function OpsApiSession({
  baseUrl,
  signIn,
  children,
}: {
  baseUrl: string;
  signIn: NonNullable<OpsProviderProps["signIn"]>;
  children: ReactNode;
}) {
  const [state, setState] = useState<SessionState>({ kind: "checking" });
  const [devSignIn, setDevSignIn] = useState(false);
  const [accessCode, setAccessCode] = useState<string | undefined>();
  const leaving = useRef(false);
  const open = useCallback(
    (token: string, me: Me, code?: string) => {
      saveSession({ baseUrl, token, ...(code ? { accessCode: code } : {}) });
      setAccessCode(code);
      leaving.current = false;
      const api = createSignedInApi({
        baseUrl,
        token,
        me,
        onSignedOut: () => {
          saveSession(null);
          setState({ kind: "signedOut", ended: !leaving.current });
        },
      });
      setState({ kind: "signedIn", api });
    },
    [baseUrl]
  );
  useEffect(() => {
    let active = true;
    // The simulation console exists only beside the development sign-in, which production refuses.
    listSignInMethods(baseUrl).then(
      (m) => active && setDevSignIn(m.some((x) => x.provider === "dev")),
      () => undefined
    );
    const saved = loadSession(baseUrl);
    if (!saved) setState({ kind: "signedOut", ended: false });
    else
      whoAmI(baseUrl, saved.token).then(
        (me) => active && open(saved.token, me, saved.accessCode),
        (e: unknown) => {
          if (!active) return;
          const refused = isApiError(e) && e.code === "AUTH_REQUIRED";
          if (refused) saveSession(null);
          setState({ kind: "signedOut", ended: refused });
        }
      );
    return () => {
      active = false;
    };
  }, [baseUrl, open]);
  // The console's world: the development provider signs each demo actor in, as the switcher did.
  const devWorld = useMemo(
    () =>
      devSignIn
        ? createRestApi({
            baseUrl,
            customerActorId: ACTOR.customerA,
            ...(accessCode ? { accessCode } : {}),
          })
        : null,
    [baseUrl, devSignIn, accessCode]
  );
  const signOut = useCallback(async () => {
    if (state.kind !== "signedIn") return;
    leaving.current = true;
    await state.api.signOut();
  }, [state]);
  const me = state.kind === "signedIn" ? state.api.me.actor : null;
  const actors = useMemo(() => (me ? [me] : []), [me]);
  if (state.kind === "checking") return <div aria-busy="true" data-testid="app-starting" />;
  if (state.kind === "signedOut") return <>{signIn({ baseUrl, ended: state.ended, onSignedIn: open })}</>;
  return (
    <OpsBody
      key={state.api.me.user.id}
      storageKey=""
      api={state.api}
      actors={actors}
      simWorld={devWorld ?? state.api}
      simAvailable={!!devWorld}
      signOut={signOut}
    >
      {children}
    </OpsBody>
  );
}

const noSignOut = async () => {};

function LocalOps({ storageKey, actorIds, children, api: injected, simUrl }: OpsProviderProps) {
  const api = useMemo(
    () => injected ?? getOpsApi(storageKey, resolveSimUrl(simUrl)),
    [injected, storageKey, simUrl]
  );
  const actors = useMemo(() => ACTORS.filter((a) => actorIds.includes(a.id)), [actorIds]);
  return (
    <OpsBody storageKey={storageKey} api={api} actors={actors} simWorld={api} simAvailable>
      {children}
    </OpsBody>
  );
}

function OpsBody({
  storageKey,
  api,
  actors,
  simWorld,
  simAvailable,
  signOut = noSignOut,
  children,
}: {
  storageKey: string;
  api: MockApi;
  actors: Actor[];
  simWorld: MockApi;
  simAvailable: boolean;
  signOut?: () => Promise<void>;
  children: ReactNode;
}) {
  const actorIds = useMemo(() => actors.map((a) => a.id), [actors]);
  const [actorId, setActorIdState] = useState(actors[0]!.id);
  const [locale, setLocaleState] = useState<Locale>("en");
  const [tick, setTick] = useState(0);
  // The server can't know the tab's `?sim=`, so shared mode only shows after hydration.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = sessionStorage.getItem(`${storageKey}.actor`);
      if (saved && actorIds.includes(saved)) setActorIdState(saved);
    } catch {
      /* ignore */
    }
  }, [storageKey, actorIds]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LOCALE_KEY);
      if (isLocale(saved)) setLocaleState(saved);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      localStorage.setItem(LOCALE_KEY, l);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const setActorId = useCallback(
    (id: string) => {
      setActorIdState(id);
      setTick((n) => n + 1);
      try {
        sessionStorage.setItem(`${storageKey}.actor`, id);
      } catch {
        /* ignore */
      }
    },
    [storageKey]
  );
  const showToast = useCallback((m: string) => {
    setToast(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // Shared mode: any committed change in another app refetches this portal's views.
  useEffect(() => {
    if (!isSharedApi(api)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api.subscribe(actorId, () => {
      clearTimeout(timer);
      timer = setTimeout(() => setTick((n) => n + 1), 80);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [api, actorId]);

  const actor = actors.find((a) => a.id === actorId) ?? actors[0]!;
  // Stable per actor, so refreshes keep data on screen while an actor switch clears it.
  const ops = useMemo(() => api.ops(actor.id), [api, actor.id]);
  const sim = useMemo(() => simWorld.ops(ACTOR.orgAdmin), [simWorld]);

  const value = useMemo<OpsState>(() => {
    const t = createTranslator(locale);
    const dtf = new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Los_Angeles",
    });
    return {
      api,
      actor,
      actors,
      setActorId,
      ops,
      sim,
      sharedUrl: !hydrated ? undefined : isSharedApi(api) ? api.baseUrl : null,
      account: isSignedInApi(api) ? { name: api.me.user.name } : null,
      signOut,
      simWorld,
      simAvailable,
      ready: hydrated,
      locale,
      setLocale,
      t,
      money: (m) => formatMoney(m, "USD", locale),
      dateTime: (iso) => dtf.format(new Date(iso)),
      errorText: (e) => {
        const key = isApiError(e) ? `error.${e.code}` : "";
        return key in catalogs.en ? t(key as MessageKey) : t("error.generic");
      },
      tick,
      refresh,
      toast,
      showToast,
    };
  }, [
    api,
    actor,
    actors,
    ops,
    sim,
    setActorId,
    locale,
    setLocale,
    tick,
    refresh,
    toast,
    showToast,
    hydrated,
    signOut,
    simWorld,
    simAvailable,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOps(): OpsState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOps must be used inside OpsProvider");
  return v;
}

/**
 * Loads data for the current actor; refetches on actor change and after every mutation.
 * Pass `enabled: false` when the actor lacks the permission, so a view that will show its Forbidden
 * state doesn't first send a request the adapter has to refuse.
 */
export function useOpsQuery<T>(fn: (ops: OpsApi) => Promise<T>, enabled = true) {
  const { ops, tick, ready } = useOps();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastOps = useRef(ops);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    // A different actor must never see the previous actor's records, even for a frame.
    if (lastOps.current !== ops) {
      lastOps.current = ops;
      setData(undefined);
    }
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    fnRef
      .current(ops)
      .then((d) => {
        if (!active) return;
        setData(d);
        setError(undefined);
      })
      .catch((e: unknown) => active && setError(e))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [ops, tick, ready, enabled]);
  return { data, error, loading, setData };
}

/**
 * Wraps a command: busy flag, success toast, error toast, and a refresh either way so a
 * VERSION_CONFLICT immediately shows the newer record.
 */
export function useCommand() {
  const { showToast, errorText, refresh, t } = useOps();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, success: string = t("ops.updated")) => {
    setBusy(key);
    try {
      await fn();
      showToast(success);
      return true;
    } catch (e) {
      showToast(errorText(e));
      return false;
    } finally {
      setBusy(null);
      refresh();
    }
  };
  return { run, busy };
}
