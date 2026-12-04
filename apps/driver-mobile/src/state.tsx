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
  defaultLocale,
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

const LOCALE_KEY = "bp.locale";

export type Tab = "work" | "history" | "profile";

const DRIVERS: Actor[] = ACTORS.filter((a) => a.id === ACTOR.driverA || a.id === ACTOR.driverB);
/** The demo drivers the sign-in screen offers under the development provider. */
export const DRIVER_IDS: readonly string[] = DRIVERS.map((d) => d.id);

interface DriverState {
  api: MockApi;
  /** The signed-in demo driver's own authorized facade; the adapter scopes every call to them. */
  ops: OpsApi;
  /** Simulation operator (Org Admin) used only by the clearly labelled simulation tools. */
  sim: OpsApi;
  driver: Actor;
  switchDriver: () => void;
  /** Who is signed in to the API; null on the simulator or in-app world, where the switcher picks a demo driver. */
  account: { name: string } | null;
  signOut: () => Promise<void>;
  /** The world the simulation tools' "other actors" step acts in. */
  simWorld: MockApi;
  /** Simulation tools are offered on the API only beside the development sign-in, which production refuses. */
  simAvailable: boolean;
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  dateTime: (iso: string) => string;
  errorText: (e: unknown) => string;
  tab: Tab;
  setTab: (t: Tab) => void;
  tick: number;
  refresh: () => void;
  toast: string | null;
  showToast: (m: string) => void;
}

const Ctx = createContext<DriverState | null>(null);

let defaultApi: MockApi | null = null;
/** The shared simulator-api when configured (ADR-019), otherwise an in-memory world (ADR-017). */
function getDefaultApi(): MockApi {
  const shared = resolveSimUrl(process.env.EXPO_PUBLIC_SIM_API_URL ?? null);
  defaultApi ??= shared ? createHttpApi({ baseUrl: shared }) : createMockApi({ seed: 1, latencyMs: 250 });
  return defaultApi;
}

export type DriverSignInView = (p: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (token: string, me: Me, accessCode?: string) => void;
}) => ReactNode;

/**
 * Chooses the backend (docs/19_M6_PLAN.md M6.6c): the production API when EXPO_PUBLIC_API_URL or a
 * local `?api=` (web) names one, behind sign-in; otherwise the shared simulator or the in-app world.
 */
export function DriverProvider({
  children,
  api: injected,
  signIn,
}: {
  children: ReactNode;
  api?: MockApi;
  signIn?: DriverSignInView;
}) {
  const apiUrl = useMemo(
    () => (injected ? null : resolveApiUrl(process.env.EXPO_PUBLIC_API_URL ?? null)),
    [injected]
  );
  if (apiUrl && signIn)
    return (
      <DriverApiSession baseUrl={apiUrl} signIn={signIn}>
        {children}
      </DriverApiSession>
    );
  const api = injected ?? getDefaultApi();
  return (
    <DriverBody api={api} drivers={DRIVERS} simWorld={api} simAvailable>
      {children}
    </DriverBody>
  );
}

const SESSION_KEY = "bp.api.session";
/** The demo access code (ADR-030) is kept beside the session: the simulation console signs in with it. */
type Saved = { baseUrl: string; token: string; accessCode?: string };
const loadSession = (baseUrl: string): Saved | null => {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? "null") as Saved | null;
    return s?.baseUrl === baseUrl ? s : null;
  } catch {
    return null;
  }
};
const saveSession = (s: Saved | null) => {
  try {
    if (s) globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify(s));
    else globalThis.localStorage?.removeItem(SESSION_KEY);
  } catch {
    /* no storage (native): the session lasts while the app runs */
  }
};

type SessionState =
  { kind: "checking" } | { kind: "signedOut"; ended: boolean } | { kind: "signedIn"; api: SignedInApi };

function DriverApiSession({
  baseUrl,
  signIn,
  children,
}: {
  baseUrl: string;
  signIn: DriverSignInView;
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
  const devWorld = useMemo(
    () => (devSignIn ? createRestApi({ baseUrl, customerActorId: ACTOR.customerA, accessCode }) : null),
    [baseUrl, devSignIn, accessCode]
  );
  const signOut = useCallback(async () => {
    if (state.kind !== "signedIn") return;
    leaving.current = true;
    await state.api.signOut();
  }, [state]);
  const me = state.kind === "signedIn" ? state.api.me.actor : null;
  const drivers = useMemo(() => (me ? [me] : []), [me]);
  if (state.kind === "checking") return null;
  if (state.kind === "signedOut") return <>{signIn({ baseUrl, ended: state.ended, onSignedIn: open })}</>;
  return (
    <DriverBody
      key={state.api.me.user.id}
      api={state.api}
      drivers={drivers}
      simWorld={devWorld ?? state.api}
      simAvailable={!!devWorld}
      signOut={signOut}
    >
      {children}
    </DriverBody>
  );
}

const noSignOut = async () => {};

function DriverBody({
  children,
  api,
  drivers,
  simWorld,
  simAvailable,
  signOut = noSignOut,
}: {
  children: ReactNode;
  api: MockApi;
  drivers: Actor[];
  simWorld: MockApi;
  simAvailable: boolean;
  signOut?: () => Promise<void>;
}) {
  const [driverIdx, setDriverIdx] = useState(0);
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);
  useEffect(() => {
    try {
      const stored = globalThis.localStorage?.getItem(LOCALE_KEY);
      if (isLocale(stored)) setLocaleState(stored);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      globalThis.localStorage?.setItem(LOCALE_KEY, l);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
  }, []);
  const [tab, setTab] = useState<Tab>("work");
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const driver = drivers[driverIdx % drivers.length]!;
  const ops = useMemo(() => api.ops(driver.id), [api, driver.id]);
  const sim = useMemo(() => simWorld.ops(ACTOR.orgAdmin), [simWorld]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  // Shared mode: dispatch offers and other apps' changes refresh this driver's screens.
  useEffect(() => {
    if (!isSharedApi(api)) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = api.subscribe(driver.id, () => {
      clearTimeout(t);
      t = setTimeout(() => setTick((n) => n + 1), 80);
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, [api, driver.id]);
  const switchDriver = useCallback(() => {
    setDriverIdx((i) => (i + 1) % drivers.length);
    setTick((n) => n + 1);
  }, [drivers.length]);

  const value = useMemo<DriverState>(() => {
    const t = createTranslator(locale);
    const dtf = new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Los_Angeles",
    });
    return {
      api,
      ops,
      sim,
      driver,
      switchDriver,
      account: isSignedInApi(api) ? { name: api.me.user.name } : null,
      signOut,
      simWorld,
      simAvailable,
      locale,
      setLocale,
      t,
      dateTime: (iso) => dtf.format(new Date(iso)),
      errorText: (e) => {
        const key = isApiError(e) ? `error.${e.code}` : "";
        return key in catalogs.en ? t(key as MessageKey) : t("error.generic");
      },
      tab,
      setTab,
      tick,
      refresh,
      toast,
      showToast,
    };
  }, [
    api,
    ops,
    sim,
    driver,
    switchDriver,
    signOut,
    simWorld,
    simAvailable,
    locale,
    tab,
    tick,
    refresh,
    toast,
    showToast,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDriver(): DriverState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDriver must be used inside DriverProvider");
  return v;
}

/** Loads data for the current driver; clears on driver switch, refetches after every command. */
export function useDriverQuery<T>(fn: (ops: OpsApi) => Promise<T>) {
  const { ops, tick } = useDriver();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastOps = useRef(ops);
  useEffect(() => {
    let active = true;
    if (lastOps.current !== ops) {
      lastOps.current = ops;
      setData(undefined);
    }
    fnRef
      .current(ops)
      .then((d) => {
        if (!active) return;
        setData(d);
        setError(undefined);
      })
      .catch((e: unknown) => active && setError(e));
    return () => {
      active = false;
    };
  }, [ops, tick]);
  return { data, error };
}

/** Runs a command with busy state, a toast either way, and a refresh so conflicts show the newer record. */
export function useCommand() {
  const { showToast, errorText, refresh, t } = useDriver();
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
