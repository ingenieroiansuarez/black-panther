"use client";

import {
  ACTOR,
  createSignedInApi,
  isApiError,
  isSignedInApi,
  resolveApiUrl,
  whoAmI,
  type CustomerApi,
  type SignedInApi,
} from "@bp/api-client";
import { isSharedApi } from "@bp/simulator-sdk";
import type { Cart, Me } from "@bp/contracts";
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
import { SignIn } from "@/app/sign-in";
import { getApi } from "./api";

const LOCALE_KEY = "bp.locale";

interface AppState {
  api: CustomerApi;
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  money: (minor: number) => string;
  dateTime: (iso: string) => string;
  /** Translated message for any thrown error (ApiError codes map to error.* keys). */
  errorText: (e: unknown) => string;
  cart: Cart | null;
  setCart: (c: Cart) => void;
  refreshCart: () => Promise<void>;
  /** The last cart request failed. */
  cartFailed: boolean;
  toast: string | null;
  showToast: (message: string) => void;
  /** Bumped when another app changes the shared world; views add it to their fetch deps. */
  live: number;
  /** The shared simulator's or API's URL, null in in-app mode, undefined until hydrated (the server cannot know it). */
  sharedUrl: string | null | undefined;
  /** Who is signed in to the API; null on the simulator or the in-app world, where identity is a demo actor. */
  account: { name: string } | null;
  /** Ends the API session and returns to sign-in. */
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

const SESSION_KEY = "bp.api.session";

type Saved = { baseUrl: string; token: string };
const loadSession = (baseUrl: string): string | null => {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as Saved | null;
    return s?.baseUrl === baseUrl ? s.token : null;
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

/**
 * Chooses the backend (docs/19_M6_PLAN.md M6.6b): the production API when NEXT_PUBLIC_API_URL or a
 * local `?api=` names one, behind a sign-in screen; otherwise the shared simulator or the in-app
 * world as before. A build without an API renders at once; `?api=` is only seen in the browser.
 */
export function AppProvider({ children }: { children: ReactNode }) {
  const buildDefault = process.env.NEXT_PUBLIC_API_URL || null;
  const [apiUrl, setApiUrl] = useState<string | null | undefined>(buildDefault ? undefined : null);
  useEffect(() => setApiUrl(resolveApiUrl(buildDefault)), [buildDefault]);
  if (apiUrl === undefined) return <Starting />;
  if (apiUrl) return <ApiSession baseUrl={apiUrl}>{children}</ApiSession>;
  return <Provider api={getApi()}>{children}</Provider>;
}

function Starting() {
  return <div className="signin" aria-busy="true" data-testid="app-starting" />;
}

type SessionState =
  { kind: "checking" } | { kind: "signedOut"; ended: boolean } | { kind: "signedIn"; api: SignedInApi };

/** Holds the API session: resumes a saved one, shows sign-in without one, and returns there when it ends. */
function ApiSession({ baseUrl, children }: { baseUrl: string; children: ReactNode }) {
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
        // Only a refused token is forgotten; offline, the sign-in screen offers a retry.
        if (isApiError(e) && e.code === "AUTH_REQUIRED") saveSession(null);
        setState({ kind: "signedOut", ended: isApiError(e) && e.code === "AUTH_REQUIRED" });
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

  if (state.kind === "checking") return <Starting />;
  if (state.kind === "signedOut")
    return <SignIn baseUrl={baseUrl} ended={state.ended} onSignedIn={(g) => open(g.token, g.me)} />;
  return (
    <Provider key={state.api.me.user.id} api={state.api} signOut={signOut}>
      {children}
    </Provider>
  );
}

const noSignOut = async () => {};

function Provider({
  api,
  signOut = noSignOut,
  children,
}: {
  api: CustomerApi;
  signOut?: () => Promise<void>;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartFailed, setCartFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [live, setLive] = useState(0);
  // The server can't know the tab's `?sim=`, so shared mode only shows after hydration.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setHydrated(true);
    try {
      const stored = localStorage.getItem(LOCALE_KEY);
      if (isLocale(stored)) setLocaleState(stored);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      setCart(await api.getCart());
      setCartFailed(false);
    } catch {
      /* the cart badge keeps its last value; the cart page offers a retry */
      setCartFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    if (!isSharedApi(api)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api.subscribe(ACTOR.customerA, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshCart();
        setLive((n) => n + 1);
      }, 80);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [api, refreshCart]);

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

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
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
      toast,
      showToast,
      live,
      sharedUrl: !hydrated ? undefined : isSharedApi(api) ? api.baseUrl : null,
      account: isSignedInApi(api) ? { name: api.me.user.name } : null,
      signOut,
    };
  }, [api, locale, setLocale, cart, cartFailed, refreshCart, toast, showToast, live, hydrated, signOut]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
