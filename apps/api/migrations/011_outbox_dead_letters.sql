-- M6.7c bounded retries with a dead-letter queue (ADR-033, docs/12 "Reliability"). The event hub
-- works out who each published event concerns before handing it to the live streams. When that keeps
-- failing for one event, the event is set aside here instead of stopping live updates for everyone:
-- it stays in the journal (platform roles still see it) and reaches nobody else's stream. Only ids,
-- the topic and the error's name are kept, never the payload or an error message.
CREATE TABLE outbox_dead_letters (
  position          bigint       PRIMARY KEY REFERENCES outbox (position) ON DELETE CASCADE,
  event_id          uuid         NOT NULL,
  topic             text         NOT NULL,
  error_name        text         NOT NULL CHECK (char_length(error_name) <= 100),
  attempts          integer      NOT NULL CHECK (attempts > 0),
  dead_lettered_at  timestamptz  NOT NULL DEFAULT now()
);
