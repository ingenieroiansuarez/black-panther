import type { Actor, CatalogItem, CatalogListing, ItemAvailability, ItemKind, Provider } from "@bp/contracts";
import { authorize, isDomainError, matchesSearch, planListingUpdate } from "@bp/domain";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { assertVersionMatched } from "../platform/concurrency";
import { appendEvent } from "../platform/outbox";

interface ItemRow {
  id: string;
  provider_id: string;
  kind: ItemKind;
  title: string;
  description: string;
  price_minor: number;
  currency: string;
  price_unit: CatalogItem["priceUnit"];
  image_url: string | null;
  active: boolean;
  version: number;
  available: number | null;
}

const ITEM_SQL = `
  SELECT c.id, c.provider_id, c.kind, c.title, c.description, c.price_minor, c.currency, c.price_unit,
         c.image_url, c.active, c.version, i.available
    FROM catalog_items c LEFT JOIN inventory_levels i ON i.item_id = c.id`;

const toItem = (r: ItemRow): CatalogItem => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  providerId: r.provider_id,
  price: { currency: r.currency, minorUnits: r.price_minor },
  priceUnit: r.price_unit,
  available: r.available,
  ...(r.image_url ? { imageUrl: r.image_url } : {}),
});
const toListing = (r: ItemRow): CatalogListing => ({ ...toItem(r), active: r.active, version: r.version });

export async function listProviders(db: Queryable): Promise<Provider[]> {
  const { rows } = await db.query<{
    id: string;
    name: string;
    confirmation_mode: Provider["confirmationMode"];
  }>("SELECT id, name, confirmation_mode FROM organizations WHERE kind = 'PROVIDER' ORDER BY id");
  return rows.map((r) => ({ id: r.id, name: r.name, confirmationMode: r.confirmation_mode }));
}

/** What customers see: active listings only (ADR-022 §1). */
export async function listItems(db: Queryable, kinds?: ItemKind[]): Promise<CatalogItem[]> {
  const { rows } = await db.query<ItemRow>(
    `${ITEM_SQL} WHERE c.active AND ($1::text[] IS NULL OR c.kind = ANY($1)) ORDER BY c.id`,
    [kinds?.length ? kinds : null]
  );
  return rows.map(toItem);
}

export async function getItem(db: Queryable, id: string): Promise<CatalogItem> {
  const { rows } = await db.query<ItemRow>(`${ITEM_SQL} WHERE c.id = $1 AND c.active`, [id]);
  if (!rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found", { id });
  return toItem(rows[0]);
}

/** Catalog search with the same matching rule as the apps (@bp/domain matchesSearch). */
export async function searchItems(db: Queryable, query: string, kinds?: ItemKind[]): Promise<CatalogItem[]> {
  return (await listItems(db, kinds)).filter((c) => matchesSearch(c, query));
}

/** Stock as checkout sees it: a hidden listing counts as sold out. */
export async function availability(db: Queryable, ids: string[]): Promise<ItemAvailability[]> {
  const { rows } = await db.query<{ id: string; active: boolean; available: number | null }>(
    `SELECT c.id, c.active, i.available FROM catalog_items c LEFT JOIN inventory_levels i ON i.item_id = c.id
      WHERE c.id = ANY($1::uuid[])`,
    [ids]
  );
  const found = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const r = found.get(id);
    if (!r) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found", { id });
    return { itemId: id, available: r.active ? r.available : 0 };
  });
}

/** A provider's own listings, including hidden ones; every listing for platform roles with catalog.read. */
export async function listListings(db: Queryable, actor: Actor): Promise<CatalogListing[]> {
  authorize(actor, "catalog.read");
  const { rows } = await db.query<ItemRow>(
    `${ITEM_SQL} WHERE $1::uuid IS NULL OR c.provider_id = $1 ORDER BY c.id`,
    [actor.organizationId]
  );
  return rows.map(toListing);
}

/**
 * Price and visibility change (SCR-PA-004, SCR-AD-018) with the shared rule from @bp/domain. The row is
 * locked, the change, its audit record and its `catalog.listing_updated` event commit together, and a
 * refusal is audited on its own.
 */
export async function updateListing(
  db: Database,
  actor: Actor,
  itemId: string,
  patch: { priceMinor?: number; active?: boolean },
  expectedVersion: number,
  correlationId: string
): Promise<CatalogListing> {
  try {
    return await db.tx(async (c) => {
      const { rows } = await c.query<ItemRow>(`${ITEM_SQL} WHERE c.id = $1 FOR UPDATE OF c`, [itemId]);
      const before = rows[0];
      if (!before) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found", { id: itemId });
      const next = planListingUpdate(
        actor,
        {
          providerId: before.provider_id,
          priceMinor: before.price_minor,
          active: before.active,
          version: before.version,
        },
        patch,
        expectedVersion
      );
      const updated = await c.query(
        `UPDATE catalog_items SET price_minor = $2, active = $3, version = $4, updated_at = now()
          WHERE id = $1 AND version = $5`,
        [itemId, next.priceMinor, next.active, next.version, before.version]
      );
      assertVersionMatched(updated, "The listing");
      await audit(c, {
        actorId: actor.id,
        organizationId: actor.organizationId,
        command: "catalog.updateListing",
        outcome: "OK",
        correlationId,
      });
      await appendEvent(c, {
        topic: "catalog.listing_updated",
        aggregateType: "CatalogItem",
        aggregateId: itemId,
        payload: {
          priceBefore: before.price_minor,
          priceAfter: next.priceMinor,
          active: next.active,
          version: next.version,
          ...(next.moderated ? { moderated: true } : {}),
        },
        correlationId,
      });
      return toListing({
        ...before,
        price_minor: next.priceMinor,
        active: next.active,
        version: next.version,
      });
    });
  } catch (e) {
    if (e instanceof ApiError || isDomainError(e)) {
      await audit(db, {
        actorId: actor.id,
        command: "catalog.updateListing",
        outcome: "REFUSED",
        errorCode: e.code,
        correlationId,
      });
    }
    throw e;
  }
}

/** Names only, no contact data (directory.read: Org Admin and Support). One entry per membership. */
export async function directory(
  db: Queryable,
  actor: Actor
): Promise<{ actors: Actor[]; providers: Provider[] }> {
  authorize(actor, "directory.read");
  const { rows } = await db.query<{
    id: string;
    name: string;
    role: Actor["role"];
    organization_id: string | null;
  }>(
    `SELECT u.id, u.display_name AS name, m.role, m.organization_id
       FROM memberships m JOIN users u ON u.id = m.user_id ORDER BY u.id, m.created_at`
  );
  return {
    actors: rows.map((r) => ({ id: r.id, name: r.name, role: r.role, organizationId: r.organization_id })),
    providers: await listProviders(db),
  };
}

/** Any item, listed or hidden, with what checkout sees as available (hidden counts as 0). */
export async function findItem(
  db: Queryable,
  id: string
): Promise<{ item: CatalogItem; active: boolean } | undefined> {
  const { rows } = await db.query<ItemRow>(`${ITEM_SQL} WHERE c.id = $1`, [id]);
  const r = rows[0];
  return r ? { item: { ...toItem(r), available: r.active ? r.available : 0 }, active: r.active } : undefined;
}
