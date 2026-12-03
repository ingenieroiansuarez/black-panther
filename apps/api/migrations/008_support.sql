-- M6.5c1 support tickets (docs/05 "Support", FLOW-007; docs/12 credit limit).

-- A customer's request for help, triaged by Panther AI's rule-based stand-in and worked by support.
-- The simulated credit a resolution gives is a ledger transaction with source TICKET.
CREATE TABLE support_tickets (
  id           uuid        PRIMARY KEY,
  customer_id  uuid        NOT NULL REFERENCES users (id),
  order_id     uuid        REFERENCES orders (id),
  category     text        NOT NULL CHECK (category IN ('ORDER_STATUS', 'MISSING_ITEM', 'DAMAGED', 'BOOKING', 'OTHER')),
  state        text        NOT NULL CHECK (state IN ('OPEN', 'TRIAGED', 'ASSIGNED', 'WAITING_CUSTOMER',
                                                     'WAITING_PROVIDER', 'RESOLVED', 'CLOSED', 'REOPENED')),
  version      integer     NOT NULL CHECK (version >= 1),
  assignee_id  uuid        REFERENCES users (id),
  ai           jsonb       NOT NULL CHECK (jsonb_typeof(ai) = 'object'),
  resolution   jsonb       CHECK (resolution IS NULL OR jsonb_typeof(resolution) = 'object'),
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL
);
CREATE INDEX support_tickets_customer ON support_tickets (customer_id, created_at DESC);
CREATE INDEX support_tickets_order ON support_tickets (order_id) WHERE order_id IS NOT NULL;

-- The conversation. Customer and agent text stays here, never in the outbox or the audit log (docs/12).
CREATE TABLE ticket_messages (
  id         uuid        PRIMARY KEY,
  ticket_id  uuid        NOT NULL REFERENCES support_tickets (id),
  author     text        NOT NULL CHECK (author IN ('CUSTOMER', 'AI', 'AGENT', 'SYSTEM')),
  author_id  uuid        REFERENCES users (id),
  body       text        NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  keyed      boolean     NOT NULL,
  params     jsonb       CHECK (params IS NULL OR jsonb_typeof(params) = 'object'),
  at         timestamptz NOT NULL,
  position   bigserial
);
CREATE INDEX ticket_messages_ticket ON ticket_messages (ticket_id, position);
