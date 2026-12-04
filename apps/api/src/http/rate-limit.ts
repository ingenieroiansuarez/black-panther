import type { NextFunction, Request, Response } from "express";
import { ApiError, toEnvelope } from "./errors";
import { correlationIdOf } from "./request-context";

export interface RateLimits {
  /** Requests per client address per minute, for everything but health checks. 0 turns it off. */
  perMinute: number;
  /** Sign-in attempts (POST /v1/auth/session) per client address per minute. 0 turns it off. */
  signInPerMinute: number;
}

/**
 * Fixed one-minute windows per client address (docs/12, ADR-030 §4). Each API instance counts on its
 * own, which is enough to blunt a flood or a guessing attack on the demo access code; a shared store
 * comes with more than one instance. Over the limit the answer is 429 RATE_LIMITED with Retry-After,
 * before anything runs. The address is `req.ip`, so behind a proxy `TRUST_PROXY` must name how many
 * hops to trust, or every caller would share the proxy's address.
 */
export function rateLimit(limits: RateLimits, now: () => number = Date.now) {
  let window = 0;
  let counts = new Map<string, number>();
  const over = (key: string, max: number) => {
    if (max <= 0) return false;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n > max;
  };
  return (req: Request, res: Response, next: NextFunction) => {
    // Routing is case-insensitive and ignores a trailing slash, so the checks must be too, or
    // `/V1/Auth/Session/` would reach sign-in without counting as one.
    const path = req.path.toLowerCase().replace(/\/+$/, "");
    if (/^\/v1\/health(\/|$)/.test(path) || req.method === "OPTIONS") return next();
    const minute = Math.floor(now() / 60_000);
    if (minute !== window) {
      // A new window: forget the last one, so memory never holds more than one minute of callers.
      window = minute;
      counts = new Map();
    }
    const who = req.ip ?? "unknown";
    const signIn = req.method === "POST" && path === "/v1/auth/session";
    if (over(`all:${who}`, limits.perMinute) || (signIn && over(`signin:${who}`, limits.signInPerMinute))) {
      const { status, body } = toEnvelope(
        new ApiError("RATE_LIMITED", "Too many requests. Wait a moment and try again."),
        correlationIdOf(res)
      );
      res.setHeader("retry-after", String(60 - Math.floor((now() % 60_000) / 1000)));
      res.status(status).json(body);
      return;
    }
    next();
  };
}
