-- M6.4b substitutions (docs/04 "Substitution", docs/05 "Substitution", REQ-SUB-01; ADR-026).

-- The curated "similar items" list Panther AI's deterministic stand-in may propose from, in order of
-- preference. Only these are ever offered: an unrelated product is never proposed just because it is in stock.
CREATE TABLE catalog_similar_items (
  item_id          uuid    NOT NULL REFERENCES catalog_items (id) ON DELETE CASCADE,
  similar_item_id  uuid    NOT NULL REFERENCES catalog_items (id) ON DELETE CASCADE,
  rank             integer NOT NULL CHECK (rank >= 1),
  PRIMARY KEY (item_id, similar_item_id),
  UNIQUE (item_id, rank),
  CHECK (item_id <> similar_item_id)
);

-- A short item on an order and the alternative proposed for it. The prices are the ones the customer
-- was shown; approval revalidates them against the live listing before anything changes.
CREATE TABLE substitutions (
  id                    uuid        PRIMARY KEY,
  order_id              uuid        NOT NULL REFERENCES orders (id),
  provider_id           uuid        NOT NULL REFERENCES organizations (id),
  original_item_id      uuid        NOT NULL REFERENCES catalog_items (id),
  original_title        text        NOT NULL,
  original_unit_minor   integer     NOT NULL CHECK (original_unit_minor >= 0),
  quantity              integer     NOT NULL CHECK (quantity >= 1),
  proposed_item_id      uuid        REFERENCES catalog_items (id),
  proposed_title        text,
  proposed_unit_minor   integer     CHECK (proposed_unit_minor >= 0),
  currency              text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  rationale             jsonb       NOT NULL CHECK (jsonb_typeof(rationale) = 'array'),
  reason                text        NOT NULL CHECK (length(reason) BETWEEN 1 AND 280),
  state                 text        NOT NULL CHECK (state IN ('DETECTED', 'PROPOSED', 'AWAITING_APPROVAL',
                                                             'APPROVED', 'REJECTED', 'EXPIRED')),
  version               integer     NOT NULL CHECK (version >= 1),
  created_at            timestamptz NOT NULL,
  expires_at            timestamptz NOT NULL CHECK (expires_at > created_at),
  decided_at            timestamptz,
  position              bigserial,
  -- A proposal names all three of the alternative's fields, or none of them.
  CHECK ((proposed_item_id IS NULL) = (proposed_title IS NULL)
     AND (proposed_item_id IS NULL) = (proposed_unit_minor IS NULL)),
  -- Decided exactly when the proposal is over.
  CHECK ((decided_at IS NOT NULL) = (state IN ('APPROVED', 'REJECTED', 'EXPIRED')))
);
CREATE INDEX substitutions_order ON substitutions (order_id);
CREATE INDEX substitutions_provider ON substitutions (provider_id, created_at DESC);
-- At most one proposal waits on an order at a time (the store reports the next one after an answer).
CREATE UNIQUE INDEX substitutions_one_pending ON substitutions (order_id) WHERE state = 'AWAITING_APPROVAL';
-- The expiry sweep looks only at proposals still waiting.
CREATE INDEX substitutions_due ON substitutions (expires_at) WHERE state = 'AWAITING_APPROVAL';
