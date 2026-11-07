import { Body, Controller, Get, Headers, Inject, Param, Patch, Query, UseGuards } from "@nestjs/common";
import { ItemKind, UpdateListing, Uuid } from "@bp/contracts";
import { z } from "zod";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./catalog.repo";

/** `?kind=PRODUCT&kind=SERVICE` or `?kind=PRODUCT,SERVICE`. */
const Kinds = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) =>
    v === undefined
      ? undefined
      : [v]
          .flat()
          .flatMap((s) => s.split(","))
          .filter(Boolean)
  )
  .pipe(z.array(ItemKind).optional());

const Ids = z
  .union([z.string(), z.array(z.string())])
  .transform((v) =>
    [v]
      .flat()
      .flatMap((s) => s.split(","))
      .filter(Boolean)
      // PostgreSQL returns uuids in lowercase; compare in that form.
      .map((s) => s.toLowerCase())
  )
  .pipe(z.array(Uuid).min(1).max(100));

/** `If-Match: 3` or `If-Match: "3"`: the listing version the editor saw. */
function versionFrom(ifMatch: string | undefined): number {
  const v = Number(ifMatch?.replace(/^W\//, "").replace(/"/g, "").trim());
  if (!ifMatch || !Number.isInteger(v) || v < 1) {
    throw new ApiError("VALIDATION_FAILED", "If-Match must carry the listing version you loaded", {
      fields: ["If-Match"],
    });
  }
  return v;
}

/** docs/06 Catalog: public browsing for everyone, listing management for providers and moderators. */
@Controller()
export class CatalogController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get("providers")
  async providers() {
    return { data: await repo.listProviders(this.db) };
  }

  @Get("catalog/items")
  async items(@Query("kind") kind: unknown) {
    return { data: await repo.listItems(this.db, parseInput(Kinds, kind)) };
  }

  @Get("catalog/items/:id")
  async item(@Param("id") id: string) {
    return { data: await repo.getItem(this.db, parseInput(Uuid, id)) };
  }

  @Get("catalog/search")
  async search(@Query("q") q: unknown, @Query("kind") kind: unknown) {
    const query = parseInput(z.string().max(100).optional(), q) ?? "";
    return { data: await repo.searchItems(this.db, query, parseInput(Kinds, kind)) };
  }

  @Get("availability")
  async availability(@Query("itemId") ids: unknown) {
    return { data: await repo.availability(this.db, parseInput(Ids, ids)) };
  }

  @Get("partner/catalog")
  @UseGuards(AuthGuard)
  async listings(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listListings(this.db, p.actor) };
  }

  @Patch("partner/catalog/:itemId")
  @UseGuards(AuthGuard)
  async update(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() correlationId: string,
    @Param("itemId") itemId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const version = versionFrom(ifMatch);
    const patch = parseInput(UpdateListing, body);
    return {
      data: await repo.updateListing(
        this.db,
        p.actor,
        parseInput(Uuid, itemId),
        patch,
        version,
        correlationId
      ),
    };
  }

  @Get("admin/directory")
  @UseGuards(AuthGuard)
  async directory(@CurrentPrincipal() p: Principal) {
    return { data: await repo.directory(this.db, p.actor) };
  }
}
