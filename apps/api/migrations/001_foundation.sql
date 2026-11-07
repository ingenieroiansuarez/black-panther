-- M6.1 foundation: the tables every module relies on (docs/03 "Dependency rules", docs/12 "Reliability").

-- One row per (actor, idempotency key). A repeat with the same request returns the stored answer;
-- the same key with a different request is refused with IDEMPOTENCY_CONFLICT.
CREATE TABLE idempotency_keys (
  actor_id      text        NOT NULL,
  key           text        NOT NULL CHECK (length(key) BETWEEN 8 AND 128),
  request_hash  text        NOT NULL,
  status        integer     NOT NULL,
  response      jsonb       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, key)
);

-- Transactional outbox: domain events are written in the same transaction as the change they
-- describe, and published later. sequence gives consumers a resume cursor.
CREATE TABLE outbox (
  sequence        bigserial   PRIMARY KEY,
  id              uuid        NOT NULL UNIQUE,
  topic           text        NOT NULL,
  aggregate_type  text        NOT NULL,
  aggregate_id    text        NOT NULL,
  payload         jsonb       NOT NULL,
  correlation_id  text        NOT NULL,
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz
);
CREATE INDEX outbox_unpublished ON outbox (sequence) WHERE published_at IS NULL;

-- Append-only audit trail of authorized commands (docs/12). No arguments or personal data.
CREATE TABLE audit_log (
  sequence        bigserial   PRIMARY KEY,
  actor_id        text        NOT NULL,
  command         text        NOT NULL,
  outcome         text        NOT NULL CHECK (outcome IN ('OK', 'REFUSED', 'FAILED')),
  error_code      text,
  correlation_id  text        NOT NULL,
  occurred_at     timestamptz NOT NULL DEFAULT now()
);
