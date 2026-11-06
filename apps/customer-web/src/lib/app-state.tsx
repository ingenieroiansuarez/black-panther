"use client";

import { ACTOR, isApiError, type CustomerApi } from "@bp/api-client";
import { isSharedApi } from "@bp/simulator-sdk";
import type { Cart } from "@bp/contracts";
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
  /** simulator-api origin in shared mode, else null. */
  /** The shared simulator's URL, null in in-app mode, undefined until hydrated (the server cannot know it). */
  sharedUrl: string | null | undefined;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => getApi(), []);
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
    };
  }, [api, locale, setLocale, cart, cartFailed, refreshCart, toast, showToast, live, hydrated]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
