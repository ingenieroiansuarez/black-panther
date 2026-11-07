-- M6.2: identity (docs/04 Identity/Organizations) and catalog (Discovery/Catalog, Inventory/Availability).

-- A provider business (store, professional, event company) or the platform itself.
CREATE TABLE organizations (
  id                 uuid        PRIMARY KEY,
  name               text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind               text        NOT NULL CHECK (kind IN ('PROVIDER', 'PLATFORM')),
  -- AUTO confirms bookings immediately, MANUAL needs provider acceptance (REQ-PRO-01). Providers only.
  confirmation_mode  text        CHECK (confirmation_mode IN ('AUTO', 'MANUAL')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'PROVIDER') = (confirmation_mode IS NOT NULL))
);

-- One identity per person (docs/00 "One identity, scoped multi-role permissions"). Credentials live
-- with the sign-in provider behind AuthAdapter, never here.
CREATE TABLE users (
  id            uuid        PRIMARY KEY,
  display_name  text        NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- A role a user holds, scoped to one organization or (organization_id NULL) to the platform.
CREATE TABLE memberships (
  id               uuid        PRIMARY KEY,
  user_id          uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  organization_id  uuid        REFERENCES organizations (id),
  role             text        NOT NULL CHECK (role IN ('CUSTOMER', 'PARTNER_STAFF', 'PROFESSIONAL', 'DRIVER',
                                                     'DISPATCHER', 'SUPPORT_AGENT', 'ORG_ADMIN')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  -- Partner staff and professionals act for an organization; the other roles do not.
  CHECK ((role IN ('PARTNER_STAFF', 'PROFESSIONAL')) = (organization_id IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (user_id, organization_id, role)
);
CREATE INDEX memberships_user ON memberships (user_id);

-- Signed-in sessions. Only a SHA-256 of the bearer token is stored, so a database leak does not leak
-- live tokens. The active membership is the context the user is acting in (docs/06 switch-context).
CREATE TABLE sessions (
  token_hash     bytea       PRIMARY KEY,
  id             uuid        NOT NULL UNIQUE,
  user_id        uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  membership_id  uuid        NOT NULL REFERENCES memberships (id) ON DELETE CASCADE,
  provider       text        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz
);

-- What a provider offers. Price is an integer amount of minor units (docs/04 Money).
CREATE TABLE catalog_items (
  id           uuid        PRIMARY KEY,
  provider_id  uuid        NOT NULL REFERENCES organizations (id),
  kind         text        NOT NULL CHECK (kind IN ('PRODUCT', 'SERVICE', 'RENTAL', 'PACKAGE', 'CUSTOM')),
  title        text        NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description  text        NOT NULL,
  price_minor  integer     NOT NULL CHECK (price_minor BETWEEN 1 AND 1000000),
  currency     char(3)     NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_unit   text        NOT NULL CHECK (price_unit IN ('UNIT', 'HOUR', 'FROM')),
  image_url    text,
  -- A listing switched off is hidden from customers and cannot be bought (ADR-022 §1).
  active       boolean     NOT NULL DEFAULT true,
  version      integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX catalog_items_provider ON catalog_items (provider_id);

-- Units on hand for stocked items. Items without a row (services, packages) are checked per time slot.
CREATE TABLE inventory_levels (
  item_id    uuid    PRIMARY KEY REFERENCES catalog_items (id),
  available  integer NOT NULL CHECK (available >= 0)
);
