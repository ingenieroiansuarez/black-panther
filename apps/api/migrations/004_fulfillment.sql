-- M6.4 fulfillment: partner order flow, inventory counts, deliveries and drivers, professional bookings
-- (docs/04 Delivery, InventoryPosition; docs/05 state machines; ADR-026).

-- Every stock change bumps the item's version, so a partner's stale count is refused (same rule as
-- the simulator's setStock): checkout reservations, releases and manual counts alike.
ALTER TABLE inventory_levels ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE FUNCTION inventory_bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;

CREATE TRIGGER inventory_levels_version
  BEFORE UPDATE OF available ON inventory_levels
  FOR EACH ROW EXECUTE FUNCTION inventory_bump_version();

-- One delivery per order. The job snapshot holds the drop-off address and unit count only, never the
-- customer's identity; assignments and evidence are append-only histories.
CREATE TABLE deliveries (
  id              uuid        PRIMARY KEY,
  order_id        uuid        NOT NULL UNIQUE REFERENCES orders (id),
  provider_id     uuid        NOT NULL REFERENCES organizations (id),
  state           text        NOT NULL CHECK (state IN ('CREATED', 'UNASSIGNED', 'ASSIGNED', 'AT_PICKUP', 'PICKED_UP',
                                                        'IN_TRANSIT', 'AT_DROPOFF', 'DELIVERED', 'DELIVERY_FAILED',
                                                        'RETURNING', 'RETURNED')),
  version         integer     NOT NULL CHECK (version >= 1),
  driver_id       uuid        REFERENCES users (id),
  dropoff         jsonb       NOT NULL,
  item_count      integer     NOT NULL CHECK (item_count >= 1),
  assignments     jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(assignments) = 'array'),
  evidence        jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),
  failure_reason  text        CHECK (length(failure_reason) <= 280),
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  position        bigserial
);
CREATE INDEX deliveries_provider ON deliveries (provider_id, created_at DESC);
CREATE INDEX deliveries_driver ON deliveries (driver_id) WHERE driver_id IS NOT NULL;

-- Whether a driver takes offers right now. A driver without a row is offline.
CREATE TABLE driver_availability (
  user_id  uuid    PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  online   boolean NOT NULL
);
