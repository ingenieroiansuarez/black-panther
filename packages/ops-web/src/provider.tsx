"use client";

import { ACTOR, ACTORS, createMockApi, isApiError, type MockApi, type OpsApi } from "@bp/api-client";
import type { Actor } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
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

interface OpsState {
  api: MockApi;
  actor: Actor;
  /** Demo actors this portal may act as (the switcher only offers these). */
  actors: Actor[];
  setActorId: (id: string) => void;
  ops: OpsApi;
  /** Simulation operator: the developer console acts with sim.control rights, clearly labelled. */
  sim: OpsApi;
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
 * One in-browser simulated world per portal, persisted to sessionStorage for demo continuity
 * only (ADR-015/017). Cross-app shared state arrives with simulator-api in M4.
 */
export function getOpsApi(storageKey: string, latencyMs = 150): MockApi {
  let api = apis.get(storageKey);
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
    apis.set(storageKey, api);
  }
  return api;
}

export interface OpsProviderProps {
  storageKey: string;
  actorIds: string[];
  children: ReactNode;
  /** Injected world for tests. */
  api?: MockApi;
}

export function OpsProvider({ storageKey, actorIds, children, api: injected }: OpsProviderProps) {
  const api = useMemo(() => injected ?? getOpsApi(storageKey), [injected, storageKey]);
  const actors = useMemo(() => ACTORS.filter((a) => actorIds.includes(a.id)), [actorIds]);
  const [actorId, setActorIdState] = useState(actors[0]!.id);
  const [locale, setLocale] = useState<Locale>("en");
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(`${storageKey}.actor`);
      if (saved && actorIds.includes(saved)) setActorIdState(saved);
    } catch {
      /* ignore */
    }
  }, [storageKey, actorIds]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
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

  const actor = actors.find((a) => a.id === actorId) ?? actors[0]!;
  // Stable per actor, so refreshes keep data on screen while an actor switch clears it.
  const ops = useMemo(() => api.ops(actor.id), [api, actor.id]);
  const sim = useMemo(() => api.ops(ACTOR.orgAdmin), [api]);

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
  }, [api, actor, actors, ops, sim, setActorId, locale, tick, refresh, toast, showToast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOps(): OpsState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOps must be used inside OpsProvider");
  return v;
}

/** Loads data for the current actor; refetches on actor change and after every mutation. */
export function useOpsQuery<T>(fn: (ops: OpsApi) => Promise<T>) {
  const { ops, tick } = useOps();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastOps = useRef(ops);
  useEffect(() => {
    let active = true;
    // A different actor must never see the previous actor's records, even for a frame.
    if (lastOps.current !== ops) {
      lastOps.current = ops;
      setData(undefined);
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
  }, [ops, tick]);
  return { data, error, loading };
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
