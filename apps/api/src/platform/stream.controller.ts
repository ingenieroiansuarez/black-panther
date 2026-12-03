import { Controller, Get, Headers, Inject, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { AuthGuard, CurrentPrincipal } from "../identity/auth.guard";
import { resolveSession, type Principal } from "../identity/sessions";
import { audiencesOf, concerns, EventHub, seesJournal, type Published } from "./event-hub";

export const PING_MS = 15_000;

function cursorOf(query: string | undefined, lastEventId: string | undefined): number | undefined {
  const raw = query ?? lastEventId;
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!/^\d{1,15}$/.test(raw) || !Number.isSafeInteger(n))
    throw new ApiError("VALIDATION_FAILED", "The cursor is the position of the last event you saw", {
      fields: ["cursor"],
    });
  return n;
}

/**
 * GET /events/stream (docs/06 "Events and subscriptions"): server-sent events from the published
 * outbox. Each principal only hears about records that concern them, as `change` notices carrying the
 * topic and the record (refetch it to see what changed); platform roles that read the audit journal
 * get the full `domain` events. `?cursor=` or Last-Event-ID resumes after a position; with neither,
 * the stream starts now. The stream is a hint to refetch, never the system of record: after a gap,
 * clients reload their views. The session is checked again at every ping, so signing out ends it.
 */
@Controller("events")
@UseGuards(AuthGuard)
export class StreamController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EventHub) private readonly hub: EventHub
  ) {}

  @Get("stream")
  async stream(
    @CurrentPrincipal() p: Principal,
    @Req() req: Request,
    @Res() res: Response,
    @Query("cursor") cursor: string | undefined,
    @Headers("last-event-id") lastEventId: string | undefined
  ): Promise<void> {
    const from = cursorOf(cursor, lastEventId);
    const journal = seesJournal(p.actor);
    const mine = audiencesOf(p.actor);
    let sent = from ?? this.hub.head;
    let ready = false;
    const queue: Published[] = [];

    const send = (e: Published) => {
      if (e.position <= sent) return;
      sent = e.position;
      if (!concerns(p.actor, e, mine)) return;
      const data = journal
        ? {
            position: e.position,
            id: e.id,
            topic: e.topic,
            aggregateType: e.aggregateType,
            aggregateId: e.aggregateId,
            payload: e.payload,
            correlationId: e.correlationId,
            occurredAt: e.occurredAt,
          }
        : {
            position: e.position,
            topic: e.topic,
            aggregateType: e.aggregateType,
            aggregateId: e.aggregateId,
            occurredAt: e.occurredAt,
          };
      res.write(
        `id: ${e.position}\nevent: ${journal ? "domain" : "change"}\ndata: ${JSON.stringify(data)}\n\n`
      );
    };

    // Listen first and hold what arrives, so nothing published while the backlog is read is lost.
    const off = this.hub.subscribe((batch) => {
      if (ready) batch.forEach(send);
      else queue.push(...batch);
    });
    let closed = false;
    const ping = setInterval(() => {
      resolveSession(
        this.db,
        req
          .header("authorization")
          ?.replace(/^Bearer /, "")
          .trim()
      )
        .then(() => res.write(": ping\n\n"))
        .catch(() => res.end());
    }, PING_MS);
    req.on("close", () => {
      closed = true;
      clearInterval(ping);
      off();
    });

    res.status(200).set({
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders();
    res.write(`event: hello\ndata: ${JSON.stringify({ cursor: from ?? this.hub.head, journal })}\n\n`);

    if (from !== undefined)
      for (let cur = from; !closed;) {
        const backlog = await this.hub.after(cur);
        if (!backlog.length) break;
        backlog.forEach(send);
        cur = backlog[backlog.length - 1]!.position;
      }
    ready = true;
    queue.splice(0).forEach(send);
  }
}
