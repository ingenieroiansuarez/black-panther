-- M6.5a private events (docs/04 "EventDraft", "Event"; docs/05 "Event"; FLOW-002; ADR-026).

-- A customer's event draft, from the wizard, a package or a Panther AI prompt. The draft is the
-- canonical EventDraft document; the quote is always recomputed from live catalog prices.
CREATE TABLE event_drafts (
  id          uuid        PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES users (id),
  draft       jsonb       NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_drafts_user ON event_drafts (user_id);

-- Which cart line came from which event draft, so checkout can open the event workspace for it.
ALTER TABLE carts ADD COLUMN draft_lines jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(draft_lines) = 'object');

-- The event workspace, opened when an event draft's lines are checked out. `version` counts applied
-- revisions (invariant 4); state moves and checklist ticks leave it alone.
CREATE TABLE events (
  id                 uuid        PRIMARY KEY,
  owner_id           uuid        NOT NULL REFERENCES users (id),
  draft_id           uuid        NOT NULL UNIQUE REFERENCES event_drafts (id),
  order_ids          uuid[]      NOT NULL,
  state              text        NOT NULL CHECK (state IN ('DRAFT', 'QUOTED', 'CONFIRMED', 'PREPARING', 'LIVE',
                                                         'COMPLETED', 'CANCELLED', 'ON_HOLD')),
  version            integer     NOT NULL CHECK (version >= 1),
  details            jsonb       NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  quote_total_minor  integer     NOT NULL CHECK (quote_total_minor >= 0),
  currency           text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  tasks              jsonb       NOT NULL CHECK (jsonb_typeof(tasks) = 'array'),
  cancel_reason      text        CHECK (length(cancel_reason) BETWEEN 1 AND 280),
  created_at         timestamptz NOT NULL,
  updated_at         timestamptz NOT NULL,
  CHECK ((cancel_reason IS NOT NULL) = (state = 'CANCELLED'))
);
CREATE INDEX events_owner ON events (owner_id, created_at DESC);
-- Providers see the events they have an order on.
CREATE INDEX events_orders ON events USING gin (order_ids);

-- The organizer's chat with the events team. The text stays here; the journal keeps only who wrote and when.
CREATE TABLE event_messages (
  id         uuid        PRIMARY KEY,
  event_id   uuid        NOT NULL REFERENCES events (id),
  author     text        NOT NULL CHECK (author IN ('ORGANIZER', 'TEAM')),
  author_id  uuid        NOT NULL REFERENCES users (id),
  body       text        NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  at         timestamptz NOT NULL,
  position   bigserial
);
CREATE INDEX event_messages_event ON event_messages (event_id, position);
