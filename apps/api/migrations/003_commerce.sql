-- M6.3 commerce: cart, addresses, checkout, orders, bookings and the simulated money ledger
-- (docs/04 Cart, CheckoutSession, Order, Booking; docs/05 state machines; ADR-026).

CREATE TABLE addresses (
  id              uuid        PRIMARY KEY,
  user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label           text        NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  line1           text        NOT NULL CHECK (length(line1) BETWEEN 1 AND 120),
  city            text        NOT NULL CHECK (length(city) >= 1),
  postal_code     text        NOT NULL CHECK (postal_code ~ '^[0-9]{5}$'),
  delivery_notes  text        CHECK (length(delivery_notes) <= 200),
  created_at      timestamptz NOT NULL DEFAULT now(),
  position        bigserial
);
CREATE INDEX addresses_user ON addresses (user_id, position);

-- One cart per customer. The lines are one document: the cart is changed only as a whole, under a
-- row lock, by the rules in @bp/domain (addLine, updateLine, removeLine, removeCommitted).
CREATE TABLE carts (
  id       uuid    PRIMARY KEY,
  user_id  uuid    NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  version  integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  lines    jsonb   NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines) = 'array')
);

-- The session document is the contract's CheckoutSession; state is copied out for queries.
CREATE TABLE checkout_sessions (
  id          uuid        PRIMARY KEY,
  user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  state       text        NOT NULL CHECK (state IN ('DRAFT', 'VALIDATING', 'REQUIRES_ACTION', 'AWAITING_PAYMENT',
                                                    'PROCESSING', 'COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED',
                                                    'CANCELLED')),
  session     jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkout_sessions_user ON checkout_sessions (user_id);

CREATE TABLE orders (
  id              uuid        PRIMARY KEY,
  user_id         uuid        NOT NULL REFERENCES users (id),
  checkout_id     uuid        NOT NULL REFERENCES checkout_sessions (id),
  provider_id     uuid        NOT NULL REFERENCES organizations (id),
  state           text        NOT NULL CHECK (state IN ('CREATED', 'ACCEPTED', 'PREPARING', 'READY', 'FULFILLING',
                                                        'FULFILLED', 'REJECTED', 'CANCEL_REQUESTED', 'CANCELLED',
                                                        'CANCEL_DENIED', 'FULFILLMENT_FAILED')),
  version         integer     NOT NULL CHECK (version >= 1),
  lines           jsonb       NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) >= 1),
  total_minor     integer     NOT NULL CHECK (total_minor >= 0),
  currency        char(3)     NOT NULL,
  address_id      uuid        NOT NULL REFERENCES addresses (id),
  time_window     jsonb       NOT NULL,
  history         jsonb       NOT NULL CHECK (jsonb_typeof(history) = 'array'),
  -- Paid from the demo wallet: refunds go back to the wallet as credit.
  paid_by_wallet  boolean     NOT NULL,
  created_at      timestamptz NOT NULL,
  position        bigserial
);
CREATE INDEX orders_user ON orders (user_id, created_at DESC);
CREATE INDEX orders_provider ON orders (provider_id, created_at DESC);

CREATE TABLE bookings (
  id              uuid        PRIMARY KEY,
  order_id        uuid        NOT NULL REFERENCES orders (id),
  provider_id     uuid        NOT NULL REFERENCES organizations (id),
  item_id         uuid        NOT NULL REFERENCES catalog_items (id),
  title           text        NOT NULL,
  hours           integer     NOT NULL CHECK (hours BETWEEN 1 AND 99),
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL CHECK (ends_at > starts_at),
  state           text        NOT NULL CHECK (state IN ('REQUESTED', 'PENDING_ACCEPTANCE', 'CONFIRMED', 'DECLINED',
                                                        'EXPIRED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED',
                                                        'CANCELLED', 'DISPUTED')),
  version         integer     NOT NULL CHECK (version >= 1),
  decline_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_order ON bookings (order_id);
CREATE INDEX bookings_provider ON bookings (provider_id, starts_at);

-- Simulated money, double entry. Every transaction posts to two or more accounts and its postings sum
-- to zero, checked when the transaction commits. Accounts: `wallet:<user>` (the demo wallet),
-- `card:<user>` (the simulated card, outside the platform) and `orders` (money held for orders).
-- `kind` is what the customer's wallet history shows; CARD_PAYMENT is not shown there.
CREATE TABLE ledger_transactions (
  id           uuid        PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES users (id),
  kind         text        NOT NULL CHECK (kind IN ('CARD_PAYMENT', 'DEBIT', 'REFUND', 'CREDIT')),
  amount_minor integer     NOT NULL CHECK (amount_minor > 0),
  currency     char(3)     NOT NULL,
  source_type  text        NOT NULL CHECK (source_type IN ('TICKET', 'ORDER', 'CHECKOUT')),
  source_id    uuid        NOT NULL,
  reason_key   text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  position     bigserial
);
CREATE INDEX ledger_transactions_user ON ledger_transactions (user_id, position DESC);

CREATE TABLE ledger_postings (
  transaction_id  uuid    NOT NULL REFERENCES ledger_transactions (id),
  account         text    NOT NULL,
  amount_minor    integer NOT NULL CHECK (amount_minor <> 0),
  PRIMARY KEY (transaction_id, account)
);
CREATE INDEX ledger_postings_account ON ledger_postings (account);

CREATE FUNCTION ledger_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT coalesce(sum(amount_minor), 0) FROM ledger_postings WHERE transaction_id = NEW.transaction_id) <> 0 THEN
    RAISE EXCEPTION 'ledger transaction % does not balance', NEW.transaction_id;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER ledger_postings_balanced
  AFTER INSERT OR UPDATE ON ledger_postings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_balanced();
