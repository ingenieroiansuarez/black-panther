import { createHash } from "node:crypto";
import { ACTOR, ACTORS, CATALOG, PROVIDERS, SEED_ADDRESSES, SIMILAR_ITEMS } from "@bp/api-client";
import type { Queryable } from "../db/database";

/** A stable membership id per demo actor, so tests and the simulator line up. */
export const membershipIdFor = (actorId: string) => {
  const h = createHash("sha256").update(`membership:${actorId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * Loads the fictional demo world (docs/10 "Demo actors", the same providers, people and catalog as
 * the simulator) into an empty database. Development and tests only: `main.ts` runs it only when
 * SEED_DEMO=1 and never with NODE_ENV=production.
 */
export async function seedDemoWorld(client: Queryable): Promise<void> {
  for (const p of PROVIDERS) {
    await client.query(
      "INSERT INTO organizations (id, name, kind, confirmation_mode) VALUES ($1, $2, 'PROVIDER', $3)",
      [p.id, p.name, p.confirmationMode]
    );
  }
  for (const a of ACTORS) {
    await client.query("INSERT INTO users (id, display_name) VALUES ($1, $2)", [a.id, a.name]);
    await client.query(
      "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, $3, $4)",
      [membershipIdFor(a.id), a.id, a.organizationId, a.role]
    );
  }
  for (const c of CATALOG) {
    await client.query(
      `INSERT INTO catalog_items (id, provider_id, kind, title, description, price_minor, currency, price_unit, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        c.id,
        c.providerId,
        c.kind,
        c.title,
        c.description,
        c.price.minorUnits,
        c.price.currency,
        c.priceUnit,
        c.imageUrl ?? null,
      ]
    );
    if (c.available !== null) {
      await client.query("INSERT INTO inventory_levels (item_id, available) VALUES ($1, $2)", [
        c.id,
        c.available,
      ]);
    }
  }
  // The curated alternatives a substitution may propose, in order of preference.
  for (const [itemId, similar] of Object.entries(SIMILAR_ITEMS))
    for (const [i, similarId] of similar.entries())
      await client.query(
        "INSERT INTO catalog_similar_items (item_id, similar_item_id, rank) VALUES ($1, $2, $3)",
        [itemId, similarId, i + 1]
      );
  // Driver A starts the day online, Driver B offline, as in the simulator.
  await client.query("INSERT INTO driver_availability (user_id, online) VALUES ($1, true), ($2, false)", [
    ACTOR.driverA,
    ACTOR.driverB,
  ]);
  // Customer A's saved address, the same fictional one the simulator starts with.
  for (const a of SEED_ADDRESSES) {
    await client.query(
      `INSERT INTO addresses (id, user_id, label, line1, city, postal_code, delivery_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [a.id, ACTOR.customerA, a.label, a.line1, a.city, a.postalCode, a.deliveryNotes ?? null]
    );
  }
}

/** True when the database already holds data, so seeding is skipped rather than duplicated. */
export async function hasData(client: Queryable): Promise<boolean> {
  const { rows } = await client.query<{ n: string }>("SELECT count(*) AS n FROM organizations");
  return Number(rows[0]!.n) > 0;
}
