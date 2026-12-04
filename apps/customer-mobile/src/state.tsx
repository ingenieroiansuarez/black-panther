import {
  ACTOR,
  createMockApi,
  createSignedInApi,
  isApiError,
  isSignedInApi,
  resolveApiUrl,
  whoAmI,
  type CustomerApi,
  type SignedInApi,
} from "@bp/api-client";
import { createHttpApi, isSharedApi, resolveSimUrl } from "@bp/simulator-sdk";
import type { Cart, Me, SessionGrant } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
  defaultLocale,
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

const LOCALE_KEY = "bp.locale";

/** Screens of the customer app. Params are plain ids so a route can be restored or deep-linked later. */
export type Route =
  | { name: "home" }
  | { name: "catalog"; kind: "delivery" | "services" }
  | { name: "item"; id: string }
  | { name: "cart" }
  | { name: "checkout"; id: string }
  | { name: "orders" }
  | { name: "order"; id: string }
  | { name: "events" }
  | { name: "wizard"; packageId?: string; draftId?: string }
  | { name: "ai" }
  | { name: "workspace"; id: string }
  | { name: "support"; orderId?: string }
  | { name: "ticket"; id: string }
  | { name: "account" }
  | { name: "wallet" }
  | { name: "notifications" };

export type Tab = "home" | "catalog" | "events" | "orders" | "cart";

interface AppState {
  api: CustomerApi;
  locale: Locale;
  setLocale: (l: Locale) => void;
  /** The last cart request failed. */
  cartFailed: boolean;
  /** simulator-api or API origin in shared mode, else null. */
  sharedUrl: string | null;
  /** Who is signed in to the API; null on the simulator or the in-app world, where identity is a demo actor. */
  account: { name: string } | null;
  /** Ends the API session and returns to sign-in. */
  signOut: () => Promise<void>;
  t: Translate;
  money: (minor: number) => string;
  dateTime: (iso: string) => string;
  errorText: (e: unknown) => string;
  cart: Cart | null;
  setCart: (c: Cart) => void;
  refreshCart: () => Promise<void>;
  toast: string | null;
  showToast: (m: string) => void;
  route: Route;
  canGoBack: boolean;
  navigate: (r: Route) => void;
  replace: (r: Route) => void;
  /** Switches tab: resets the stack to that tab's root screen. */
  reset: (r: Route) => void;
  back: () => void;
  /** Bumped when another app changes the shared world. */
  live: number;
}

const Ctx = createContext<AppState | null>(null);

let defaultApi: CustomerApi | null = null;
/**
 * The shared simulator-api when EXPO_PUBLIC_SIM_API_URL (or `?sim=` on web) points at one
 * (ADR-019); otherwise the same deterministic in-memory mock as customer-web (ADR-015).
 */
function getDefaultApi(): CustomerApi {
  const shared = resolveSimUrl(process.env.EXPO_PUBLIC_SIM_API_URL ?? null);
  defaultApi ??= shared ? createHttpApi({ baseUrl: shared }) : createMockApi({ seed: 1, latencyMs: 250 });
  return defaultApi;
}

const SESSION_KEY = "bp.api.session";
const loadSession = (baseUrl: string): string | null => {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? "null") as {
      baseUrl: string;
      token: string;
    } | null;
    return s?.baseUrl === baseUrl ? s.token : null;
  } catch {
    return null;
  }
};
const saveSession = (s: { baseUrl: string; token: string } | null) => {
  try {
    if (s) globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify(s));
    else globalThis.localStorage?.removeItem(SESSION_KEY);
  } catch {
    /* no storage (native): the session lasts while the app runs */
  }
};

/** What to show before the app has a signed-in API session. */
export type SignInView = (p: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (g: SessionGrant) => void;
}) => ReactNode;

/**
 * Chooses the backend (docs/19_M6_PLAN.md M6.6b): the production API when EXPO_PUBLIC_API_URL or a
 * local `?api=` (web) names one, behind sign-in; otherwise the shared simulator or the in-app world.
 */
export function AppProvider({
  children,
  api: injected,
  signIn,
}: {
  children: ReactNode;
  api?: CustomerApi;
  signIn?: SignInView;
}) {
  const apiUrl = useMemo(
    () => (injected ? null : resolveApiUrl(process.env.EXPO_PUBLIC_API_URL ?? null)),
    [injected]
  );
  if (apiUrl && signIn)
    return (
      <ApiSession baseUrl={apiUrl} signIn={signIn}>
        {children}
      </ApiSession>
    );
  return <Provider api={injected ?? getDefaultApi()}>{children}</Provider>;
}

type SessionState =
  { kind: "checking" } | { kind: "signedOut"; ended: boolean } | { kind: "signedIn"; api: SignedInApi };

function ApiSession({
  baseUrl,
  signIn,
  children,
}: {
  baseUrl: string;
  signIn: SignInView;
  children: ReactNode;
}) {
  const [state, setState] = useState<SessionState>({ kind: "checking" });
  const leaving = useRef(false);
  const open = useCallback(
    (token: string, me: Me) => {
      saveSession({ baseUrl, token });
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
    const token = loadSession(baseUrl);
    if (!token) return setState({ kind: "signedOut", ended: false });
    let active = true;
    whoAmI(baseUrl, token).then(
      (me) => active && open(token, me),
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
  const signOut = useCallback(async () => {
    if (state.kind !== "signedIn") return;
    leaving.current = true;
    await state.api.signOut();
  }, [state]);
  if (state.kind === "checking") return null;
  if (state.kind === "signedOut")
    return <>{signIn({ baseUrl, ended: state.ended, onSignedIn: (g) => open(g.token, g.me) })}</>;
  return (
    <Provider key={state.api.me.user.id} api={state.api} signOut={signOut}>
      {children}
    </Provider>
  );
}

const noSignOut = async () => {};

function Provider({
  children,
  api,
  signOut = noSignOut,
}: {
  children: ReactNode;
  api: CustomerApi;
  signOut?: () => Promise<void>;
}) {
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
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartFailed, setCartFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [live, setLive] = useState(0);
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refreshCart = useCallback(async () => {
    try {
      setCart(await api.getCart());
      setCartFailed(false);
    } catch {
      /* the badge keeps its last value; the cart screen offers a retry */
      setCartFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Shared mode: changes made in other apps refetch the cart and live views.
  useEffect(() => {
    if (!isSharedApi(api)) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = api.subscribe(ACTOR.customerA, () => {
      clearTimeout(t);
      t = setTimeout(() => {
        void refreshCart();
        setLive((n) => n + 1);
      }, 80);
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, [api, refreshCart]);

  const showToast = useCallback((m: string) => {
    setToast(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const value = useMemo<AppState>(() => {
    const t = createTranslator(locale);
    const dtf = new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Los_Angeles",
    });
    return {
      api,
      locale,
      setLocale,
      t,
      money: (m) => formatMoney(m, "USD", locale),
      dateTime: (iso) => dtf.format(new Date(iso)),
      errorText: (e) => {
        const key = isApiError(e) ? `error.${e.code}` : "";
        return key in catalogs.en ? t(key as MessageKey) : t("error.generic");
      },
      cart,
      setCart,
      refreshCart,
      cartFailed,
      sharedUrl: isSharedApi(api) ? api.baseUrl : null,
      account: isSignedInApi(api) ? { name: api.me.user.name } : null,
      signOut,
      toast,
      showToast,
      route: stack[stack.length - 1]!,
      canGoBack: stack.length > 1,
      navigate: (r) => setStack((s) => [...s, r]),
      replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
      reset: (r) => setStack([r]),
      back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
      live,
    };
  }, [api, locale, cart, refreshCart, toast, showToast, stack, live, signOut]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}

/** Runs `fn` on mount and when `deps` change; exposes loading/error/retry. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    fnRef
      .current()
      .then((d) => active && setData(d))
      .catch((e: unknown) => active && setError(e))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading, reload, setData };
}

let keyCounter = 0;
/** Idempotency key for one user intent, reused across retries of that intent. */
export function newIdempotencyKey(prefix: string): string {
  keyCounter += 1;
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${keyCounter}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${rand}`;
}
