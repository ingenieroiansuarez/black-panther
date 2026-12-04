import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { demoDatabase, startApi } from "./testing";

const spec = parse(
  readFileSync(fileURLToPath(new URL("../../../contracts/openapi.yaml", import.meta.url)), "utf8")
) as {
  paths: Record<string, Record<string, unknown>>;
};

describe("contract: the API serves only what contracts/openapi.yaml documents", () => {
  it("every route, with its method, is in the spec", async () => {
    // With the development simulation on, so its routes are checked too.
    const { app } = await startApi(await demoDatabase(), { simulation: true });
    const express = app.getHttpAdapter().getInstance();
    const routes: { path: string; methods: Record<string, boolean> }[] = express.router.stack
      .filter((l: { route?: unknown }) => l.route)
      .map((l: { route: { path: string; methods: Record<string, boolean> } }) => l.route);
    expect(routes.length).toBeGreaterThan(10);
    for (const r of routes) {
      const path = r.path.replace(/^\/v1/, "").replace(/:(\w+)/g, "{$1}");
      for (const method of Object.keys(r.methods)) {
        expect(spec.paths[path]?.[method], `${method.toUpperCase()} ${path}`).toBeDefined();
      }
    }
  });
});
