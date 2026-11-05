"use client";

import { createMockApi, type CustomerApi } from "@bp/api-client";

const STORAGE_KEY = "bp.sim.v2";
let instance: CustomerApi | null = null;

/**
 * Browser-side API instance. M2 uses the deterministic in-process mock, persisted to
 * sessionStorage for demo continuity only (ADR-015). M4 replaces this with an HTTP client
 * against simulator-api behind the same interface.
 */
export function getApi(): CustomerApi {
  if (instance) return instance;
  const latency = Number(process.env.NEXT_PUBLIC_SIM_LATENCY_MS ?? 250);
  instance = createMockApi({
    seed: 1,
    latencyMs: Number.isFinite(latency) ? latency : 250,
    storage: {
      load: () => {
        try {
          return sessionStorage.getItem(STORAGE_KEY);
        } catch {
          return null;
        }
      },
      save: (state) => {
        try {
          sessionStorage.setItem(STORAGE_KEY, state);
        } catch {
          /* storage unavailable */
        }
      },
    },
  });
  return instance;
}

/** Stable idempotency key for one user intent (reused across retries of that intent). */
export function newIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${rand}`;
}
