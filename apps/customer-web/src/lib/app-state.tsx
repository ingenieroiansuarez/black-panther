"use client";

import {
  createTranslator,
  defaultLocale,
  formatMoney,
  isLocale,
  type Locale,
  type Translate,
} from "@bp/i18n";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cartReducer, emptyCart, isCartState, type CartAction, type CartState } from "./cart";

const LOCALE_KEY = "bp.locale";
const CART_KEY = "bp.demoCart";

interface AppState {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translate;
  money: (minor: number) => string;
  cart: CartState;
  dispatch: (a: CartAction) => void;
  toast: string | null;
  showToast: (message: string) => void;
}

const Ctx = createContext<AppState | null>(null);

function safeGet(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}
function safeSet(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    /* storage unavailable (private mode); demo continues in memory */
  }
}

/**
 * Client state for the M1 prototype. The cart lives in sessionStorage only as a demo
 * convenience; it is NOT the system of record. M4 moves it to simulator-api (ADR-003).
 */
export function AppProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const [toast, setToast] = useState<string | null>(null);
  // State (not a ref) so persistence only runs after the restored cart has rendered;
  // otherwise Strict Mode's effect replay can overwrite storage with the empty initial cart.
  const [hydrated, setHydrated] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const storedLocale = safeGet(() => localStorage, LOCALE_KEY);
    if (isLocale(storedLocale)) setLocaleState(storedLocale);
    const raw = safeGet(() => sessionStorage, CART_KEY);
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isCartState(parsed)) dispatch({ type: "replace", state: parsed });
      } catch {
        /* ignore corrupt demo state */
      }
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) safeSet(() => sessionStorage, CART_KEY, JSON.stringify(cart));
  }, [hydrated, cart]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    safeSet(() => localStorage, LOCALE_KEY, l);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const value = useMemo<AppState>(() => {
    const t = createTranslator(locale);
    return {
      locale,
      setLocale,
      t,
      money: (m) => formatMoney(m, "USD", locale),
      cart,
      dispatch,
      toast,
      showToast,
    };
  }, [locale, setLocale, cart, toast, showToast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
