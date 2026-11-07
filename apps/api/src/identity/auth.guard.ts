import {
  createParamDecorator,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Database } from "../db/database";
import { resolveSession, type Principal } from "./sessions";

const bearer = (req: Request) => {
  const h = req.header("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() || undefined : undefined;
};

/** Requires a live session. Authorization of the action itself happens in the domain rules. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Database) private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const http = ctx.switchToHttp();
    const principal = await resolveSession(this.db, bearer(http.getRequest<Request>()));
    http.getResponse<Response>().locals.principal = principal;
    return true;
  }
}

/** The signed-in principal, set by AuthGuard. */
export const CurrentPrincipal = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal =>
    ctx.switchToHttp().getResponse<Response>().locals.principal
);

/** The request's correlation id, for audit rows and outbox events. */
export const CorrelationId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getResponse<Response>().locals.correlationId
);
