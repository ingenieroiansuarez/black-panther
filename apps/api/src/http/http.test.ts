import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ErrorEnvelope, HealthStatus } from "@bp/contracts";
import { parse } from "yaml";
import { Database } from "../db/database";
import { migratedDatabase, startApi } from "../testing";

const db = await migratedDatabase();
const api = await startApi(db);

describe("API foundation over HTTP", () => {
  it("answers liveness and readiness in the contract shape", async () => {
    for (const path of ["/health/live", "/health/ready"]) {
      const res = await fetch(api.base + path);
      expect(res.status, path).toBe(200);
      const body = (await res.json()) as { data: unknown };
      expect(HealthStatus.parse(body.data)).toMatchObject({ status: "UP" });
    }
  });

  it("every path it serves is documented in contracts/openapi.yaml", () => {
    const spec = parse(
      readFileSync(fileURLToPath(new URL("../../../../contracts/openapi.yaml", import.meta.url)), "utf8")
    );
    for (const path of ["/health/live", "/health/ready"]) expect(spec.paths[path]?.get, path).toBeDefined();
  });

  it("an unknown route is a RESOURCE_NOT_FOUND envelope with the correlation id", async () => {
    const res = await fetch(`${api.base}/nope`);
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(await res.json());
    expect(body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(body.error.correlationId).toBe(res.headers.get("x-correlation-id"));
  });

  it("malformed JSON is a VALIDATION_FAILED envelope, not a stack trace", async () => {
    const res = await fetch(`${api.base}/health/live`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(422);
    const text = await res.text();
    const body = ErrorEnvelope.parse(JSON.parse(text));
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(text).not.toMatch(/at .*\.(ts|js):\d+/);
    // The parser rejects the body before any route runs; the request still gets a correlation id and a log line.
    const id = res.headers.get("x-correlation-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.error.correlationId).toBe(id);
    expect(api.lines.find((l) => l.correlationId === id)).toMatchObject({ status: 422 });
  });

  it("keeps a safe caller correlation id and replaces an unsafe one", async () => {
    const kept = await fetch(`${api.base}/health/live`, {
      headers: { "x-correlation-id": "client-abc-12345" },
    });
    expect(kept.headers.get("x-correlation-id")).toBe("client-abc-12345");
    const replaced = await fetch(`${api.base}/health/live`, {
      headers: { "x-correlation-id": "<script>alert(1)</script>" },
    });
    expect(replaced.headers.get("x-correlation-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("logs one JSON line per request without the query string, headers or body", async () => {
    await fetch(`${api.base}/health/live?email=someone%40example.com`, {
      headers: { authorization: "Bearer secret-token", "x-correlation-id": "log-check-0001" },
    });
    const line = api.lines.find((l) => l.correlationId === "log-check-0001");
    expect(line).toMatchObject({
      level: "info",
      msg: "request",
      method: "GET",
      path: "/v1/health/live",
      status: 200,
    });
    expect(typeof line!.durationMs).toBe("number");
    const all = JSON.stringify(api.lines);
    expect(all).not.toContain("someone");
    expect(all).not.toContain("secret-token");
  });

  it("does not advertise the framework", async () => {
    const res = await fetch(`${api.base}/health/live`);
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
});

describe("database connection errors", () => {
  it("an error from an idle pooled connection is reported, not thrown", () => {
    const seen: string[] = [];
    const flaky = new Database("postgres://postgres@127.0.0.1:1/none", (e) => seen.push(e.message));
    // What pg.Pool emits when PostgreSQL restarts under an idle client. Unhandled, this would end the process.
    expect(() =>
      flaky.pool.emit("error", new Error("terminating connection due to administrator command"))
    ).not.toThrow();
    expect(seen).toEqual(["terminating connection due to administrator command"]);
    return flaky.close();
  });

  it("a Database without a callback still survives the event", () => {
    const quiet = new Database("postgres://postgres@127.0.0.1:1/none");
    expect(() => quiet.pool.emit("error", new Error("connection reset"))).not.toThrow();
    return quiet.close();
  });
});

describe("readiness when the database is down", () => {
  it("is a DEPENDENCY_UNAVAILABLE envelope with 503, while liveness stays up", async () => {
    const down = new Database("postgres://postgres@127.0.0.1:1/none");
    const broken = await startApi(down);
    const ready = await fetch(`${broken.base}/health/ready`);
    expect(ready.status).toBe(503);
    expect(ErrorEnvelope.parse(await ready.json()).error.code).toBe("DEPENDENCY_UNAVAILABLE");
    expect((await fetch(`${broken.base}/health/live`)).status).toBe(200);
    await down.close();
  });
});
