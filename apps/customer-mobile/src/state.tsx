import { createMockApi, isApiError, type CustomerApi } from "@bp/api-client";
import type { Cart } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
  defaultLocale,
  formatMoney,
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

/** Screens of the M2 customer app. Params are plain ids so a route can be restored or deep-linked later. */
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
  | { name: "ai" };

export type Tab = "home" | "catalog" | "events" | "orders" | "cart";

interface AppState {
  api: CustomerApi;
  locale: Locale;
  setLocale: (l: Locale) => void;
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
}

const Ctx = createContext<AppState | null>(null);

let defaultApi: CustomerApi | null = null;
/**
 * The same deterministic mock adapter as customer-web (ADR-015), kept in memory: the mobile
 * prototype has no persistence. M4 swaps this for the simulator-api HTTP client.
 */
function getDefaultApi(): CustomerApi {
  defaultApi ??= createMockApi({ seed: 1, latencyMs: 250 });
  return defaultApi;
}

export function AppProvider({ children, api: injected }: { children: ReactNode; api?: CustomerApi }) {
  const api = useMemo(() => injected ?? getDefaultApi(), [injected]);
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  const [cart, setCart] = useState<Cart | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refreshCart = useCallback(async () => {
    try {
      setCart(await api.getCart());
    } catch {
      /* the badge keeps its last value; screens show their own errors */
    }
  }, [api]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => () => clearTimeout(timer.current), []);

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
      toast,
      showToast,
      route: stack[stack.length - 1]!,
      canGoBack: stack.length > 1,
      navigate: (r) => setStack((s) => [...s, r]),
      replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
      reset: (r) => setStack([r]),
      back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    };
  }, [api, locale, cart, refreshCart, toast, showToast, stack]);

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
