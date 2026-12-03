-- M6.5c3 notifications (docs/05 "Notifications", docs/06): feeds are read from the published outbox;
-- only how far each profile has read is stored. Positions are the outbox's publication order.
CREATE TABLE notification_reads (
  membership_id  uuid    PRIMARY KEY REFERENCES memberships (id) ON DELETE CASCADE,
  up_to          bigint  NOT NULL CHECK (up_to >= 0)
);

-- Who did what is read from the audit record written in the same transaction as the event, never
-- from the correlation id, which clients may reuse across commands. Rows written before this
-- migration keep a NULL transaction and fall back to the correlation id.
ALTER TABLE audit_log ADD COLUMN tx xid8, ADD COLUMN organization_id uuid;
ALTER TABLE audit_log ALTER COLUMN tx SET DEFAULT pg_current_xact_id();
ALTER TABLE outbox ADD COLUMN tx xid8;
ALTER TABLE outbox ALTER COLUMN tx SET DEFAULT pg_current_xact_id();
CREATE INDEX audit_log_tx ON audit_log (tx);
