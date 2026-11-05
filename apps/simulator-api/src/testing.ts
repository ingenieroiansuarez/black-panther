/* eslint-disable @typescript-eslint/no-explicit-any -- HTTP response bodies are inspected loosely in these tests. */
/** Test helpers: a simulator-api on a random port, closed after each test. */
import type { AddressInfo } from "node:net";
import { SEED_ADDRESSES } from "@bp/api-client";
import { afterEach } from "vitest";
import { createSimServer } from "./server";

export const servers: { close: () => void }[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

export async function start(dbPath?: string) {
  const sim = createSimServer({ dbPath });
  await new Promise<void>((r) => sim.server.listen(0, r));
  const base = `http://127.0.0.1:${(sim.server.address() as AddressInfo).port}`;
  servers.push({
    close: () => {
      sim.server.closeAllConnections();
      sim.server.close();
      sim.store.close();
    },
  });
  const rpc = async (
    actor: string,
    facet: string,
    method: string,
    args: unknown[] = [],
    headers: Record<string, string> = {}
  ) => {
    const res = await fetch(`${base}/v1/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-demo-actor": actor, ...headers },
      body: JSON.stringify({ facet, method, args }),
    });
    return {
      status: res.status,
      replayed: res.headers.get("idempotent-replayed") === "true",
      correlationId: res.headers.get("x-correlation-id"),
      body: (await res.json()) as { data?: any; error?: { code: string } },
    };
  };
  const post = async (path: string, actor: string, body: unknown = {}) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-demo-actor": actor },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as { data?: any; error?: { code: string } } };
  };
  const get = async (path: string, actor: string) => {
    const res = await fetch(`${base}${path}`, { headers: { "x-demo-actor": actor } });
    return { status: res.status, body: (await res.json()) as { data?: any; error?: { code: string } } };
  };
  return { base, rpc, post, get, sim };
}

export const confirm = {
  addressId: SEED_ADDRESSES[0]!.id,
  window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
  paymentMethod: "SIM_CARD_OK",
};
