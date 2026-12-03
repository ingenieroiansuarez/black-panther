-- M6.5c3 notifications (docs/05 "Notifications", docs/06): feeds are read from the published outbox;
-- only how far each profile has read is stored. Positions are the outbox's publication order.
CREATE TABLE notification_reads (
  membership_id  uuid    PRIMARY KEY REFERENCES memberships (id) ON DELETE CASCADE,
  up_to          bigint  NOT NULL CHECK (up_to >= 0)
);
