import { Controller, Get, Inject } from "@nestjs/common";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";

/** Liveness and readiness probes (docs/12 "health checks"). They expose no versions or configuration. */
@Controller("health")
export class HealthController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get("live")
  live() {
    return { data: { status: "UP" } };
  }

  @Get("ready")
  async ready() {
    if (!(await this.db.ping()))
      throw new ApiError("DEPENDENCY_UNAVAILABLE", "The database is not reachable");
    return { data: { status: "UP", checks: { database: "UP" } } };
  }
}
