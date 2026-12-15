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
      if (!concerns(p.actor, e, mine)) {
        // A store's stock count is its own, but what customers can buy changed: they hear only that
        // the item's availability changed, so a cart or planner open on it refetches (ADR-029 §9).
        if (e.aggregateType !== "Inventory") return;
        const data = {
          position: e.position,
          topic: "catalog.availability_changed",
          aggregateType: "CatalogItem",
          aggregateId: e.aggregateId,
          occurredAt: e.occurredAt,
        };
        res.write(`id: ${e.position}\nevent: change\ndata: ${JSON.stringify(data)}\n\n`);
        return;
      }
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

    // The stream keeps the authorization it opened with only while the session still has it: signing
    // out or switching to another profile (POST /session/switch-context) ends it, and the client
    // reconnects under the new profile. Checked before each live batch and at every ping.
    const token = req
      .header("authorization")
      ?.replace(/^Bearer /, "")
      .trim();
    const still = () =>
      resolveSession(this.db, token).then(
        (now) => now.membership.id === p.membership.id,
        () => false
      );
    let closed = false;
    let chain = Promise.resolve();
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearTimeout(limit);
      off();
      offReset();
      res.end();
    };
    const deliver = (batch: Published[]) => {
      chain = chain.then(async () => {
        if (closed) return;
        if (!(await still())) return end();
        batch.forEach(send);
      });
    };

    // Listen first and hold what arrives, so nothing published while the backlog is read is lost.
    const off = this.hub.subscribe((batch) => {
      if (ready) deliver(batch);
      else queue.push(...batch);
    });
    const offReset = this.hub.onReset(() => end());
    const ping = setInterval(() => {
      chain = chain.then(async () => {
        if (closed) return;
        if (await still()) res.write(": ping\n\n");
        else end();
      });
    }, PING_MS);
    // Under a host's maximum response time, end first: the client reconnects from its cursor.
    const limit = this.hub.streamMaxMs ? setTimeout(() => end(), this.hub.streamMaxMs) : undefined;
    req.on("close", () => {
      closed = true;
      clearInterval(ping);
      clearTimeout(limit);
      off();
      offReset();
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
    deliver(queue.splice(0));
  }
}
