import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, UseGuards } from "@nestjs/common";
import {
  AdvanceEvent,
  DecideEventRevision,
  DraftFromPrompt,
  EventDraft,
  NewEventDraft,
  PostEventMessage,
  ProposeEventRevision,
  ReasonBody,
  SetEventTask,
  Uuid,
} from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./events.repo";
import * as revisions from "./revisions.repo";

const id = (v: string) => parseInput(Uuid, v.toLowerCase());

function customerId(p: Principal): string {
  if (p.actor.role !== "CUSTOMER")
    throw new ApiError("FORBIDDEN_SCOPE", "Switch to your customer profile to plan an event");
  return p.actor.id;
}

/**
 * docs/06 "Events" (M6.5a). The organizer drafts an event (wizard, package or Panther AI prompt),
 * quotes it, puts it in the cart and, once bought, works its checklist and chats with the events team.
 * The events team moves the event along or cancels it; providers see the events they have work on.
 * M6.5b: the organizer proposes changes (revisions) the events team approves or rejects.
 */
@Controller()
@UseGuards(AuthGuard)
export class EventsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /* ---------- drafts ---------- */

  @Post("event-drafts")
  @HttpCode(201)
  async newDraft(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const user = customerId(p);
    const req = parseInput(NewEventDraft, body ?? {});
    return {
      data: await repo.newEventDraft(this.db, user, {
        ...(req.packageId ? { packageId: req.packageId.toLowerCase() } : {}),
        ...(req.locale ? { locale: req.locale } : {}),
      }),
    };
  }

  @Post("event-drafts/from-prompt")
  @HttpCode(201)
  async fromPrompt(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const user = customerId(p);
    const { prompt, locale } = parseInput(DraftFromPrompt, body);
    return { data: await repo.draftEventFromPrompt(this.db, user, prompt, locale) };
  }

  @Get("event-drafts/:id")
  async draft(@CurrentPrincipal() p: Principal, @Param("id") draftId: string) {
    return { data: await repo.getEventDraft(this.db, customerId(p), id(draftId)) };
  }

  @Put("event-drafts/:id")
  async saveDraft(@CurrentPrincipal() p: Principal, @Param("id") draftId: string, @Body() body: unknown) {
    const user = customerId(p);
    return { data: await repo.saveEventDraft(this.db, user, id(draftId), parseInput(EventDraft, body)) };
  }

  @Get("event-drafts/:id/quote")
  async quote(@CurrentPrincipal() p: Principal, @Param("id") draftId: string) {
    return { data: await repo.quoteEventDraft(this.db, customerId(p), id(draftId)) };
  }

  @Post("event-drafts/:id/cart")
  @HttpCode(200)
  async toCart(@CurrentPrincipal() p: Principal, @Param("id") draftId: string) {
    return { data: await repo.addEventDraftToCart(this.db, customerId(p), id(draftId)) };
  }

  /* ---------- the organizer's events ---------- */

  @Get("events")
  async events(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listEvents(this.db, customerId(p)) };
  }

  @Get("events/:id")
  async event(@CurrentPrincipal() p: Principal, @Param("id") eventId: string) {
    return { data: await repo.getEvent(this.db, customerId(p), id(eventId)) };
  }

  @Put("events/:id/tasks/:taskId")
  async task(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Param("taskId") taskId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const { done } = parseInput(SetEventTask, body);
    return { data: await repo.setEventTask(this.db, user, id(eventId), id(taskId), done, cid) };
  }

  @Get("events/:id/messages")
  async messages(@CurrentPrincipal() p: Principal, @Param("id") eventId: string) {
    return { data: await repo.listMyEventMessages(this.db, customerId(p), id(eventId)) };
  }

  @Post("events/:id/messages")
  @HttpCode(200)
  async post(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const msg = parseInput(PostEventMessage, body);
    return { data: await repo.postMyEventMessage(this.db, user, id(eventId), msg.body, cid) };
  }

  /* ---------- the organizer's revisions (M6.5b) ---------- */

  @Get("events/:id/revisions")
  async revisions(@CurrentPrincipal() p: Principal, @Param("id") eventId: string) {
    return { data: await revisions.listMyRevisions(this.db, customerId(p), id(eventId)) };
  }

  @Post("events/:id/revisions")
  @HttpCode(200)
  async propose(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const req = parseInput(ProposeEventRevision, body);
    return { data: await revisions.proposeRevision(this.db, user, id(eventId), req, cid) };
  }

  @Post("event-revisions/:id/withdraw")
  @HttpCode(200)
  async withdraw(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") revisionId: string
  ) {
    return { data: await revisions.withdrawRevision(this.db, customerId(p), id(revisionId), cid) };
  }

  @Post("event-revisions/:id/rebase")
  @HttpCode(200)
  async rebase(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") revisionId: string
  ) {
    return { data: await revisions.rebaseRevision(this.db, customerId(p), id(revisionId), cid) };
  }

  /* ---------- events team and providers ---------- */

  @Get("partner/event-revisions")
  async opsRevisions(@CurrentPrincipal() p: Principal) {
    return { data: await revisions.listOpsRevisions(this.db, p.actor) };
  }

  @Post("partner/event-revisions/:id/decision")
  @HttpCode(200)
  async decide(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") revisionId: string,
    @Body() body: unknown
  ) {
    const { approve, note } = parseInput(DecideEventRevision, body);
    return { data: await revisions.decideRevision(this.db, p.actor, id(revisionId), approve, note, cid) };
  }

  @Get("partner/events")
  async opsEvents(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listOpsEvents(this.db, p.actor) };
  }

  @Get("partner/events/:id/messages")
  async opsMessages(@CurrentPrincipal() p: Principal, @Param("id") eventId: string) {
    return { data: await repo.listOpsEventMessages(this.db, p.actor, id(eventId)) };
  }

  @Post("partner/events/:id/messages")
  @HttpCode(200)
  async opsPost(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Body() body: unknown
  ) {
    const msg = parseInput(PostEventMessage, body);
    return { data: await repo.postOpsEventMessage(this.db, p.actor, id(eventId), msg.body, cid) };
  }

  @Post("partner/events/:id/advance")
  @HttpCode(200)
  async advance(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Body() body: unknown
  ) {
    const { to } = parseInput(AdvanceEvent, body);
    return { data: await repo.advanceEvent(this.db, p.actor, id(eventId), to, cid) };
  }

  @Post("partner/events/:id/cancel")
  @HttpCode(200)
  async cancel(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") eventId: string,
    @Body() body: unknown
  ) {
    const { reason } = parseInput(ReasonBody, body);
    return { data: await repo.cancelEvent(this.db, p.actor, id(eventId), reason, cid) };
  }
}
