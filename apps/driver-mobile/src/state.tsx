import { ACTOR, ACTORS, createMockApi, isApiError, type MockApi, type OpsApi } from "@bp/api-client";
import { createHttpApi, isSharedApi, resolveSimUrl } from "@bp/simulator-sdk";
import type { Actor } from "@bp/contracts";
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

interface DriverState {
  api: MockApi;
  /** The signed-in demo driver's own authorized facade; the adapter scopes every call to them. */
  ops: OpsApi;
  /** Simulation operator (Org Admin) used only by the clearly labelled simulation tools. */
  sim: OpsApi;
  driver: Actor;
  switchDriver: () => void;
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

export function DriverProvider({ children, api: injected }: { children: ReactNode; api?: MockApi }) {
  const api = useMemo(() => injected ?? getDefaultApi(), [injected]);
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

  const driver = DRIVERS[driverIdx]!;
  const ops = useMemo(() => api.ops(driver.id), [api, driver.id]);
  const sim = useMemo(() => api.ops(ACTOR.orgAdmin), [api]);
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
    setDriverIdx((i) => (i + 1) % DRIVERS.length);
    setTick((n) => n + 1);
  }, []);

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
  }, [api, ops, sim, driver, switchDriver, locale, tab, tick, refresh, toast, showToast]);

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
