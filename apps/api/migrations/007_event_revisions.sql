-- M6.5b event revisions (docs/05 "EventRevision", FLOW-006, invariant 4; ADR-021, ADR-027 rule 2).

-- A proposed change to an event's details, with the impact shown to the organizer and the team.
-- base_details keeps the event as it was when the change was proposed, for the three-way merge
-- a rebase does after a conflict.
CREATE TABLE event_revisions (
  id               uuid        PRIMARY KEY,
  event_id         uuid        NOT NULL REFERENCES events (id),
  base_version     integer     NOT NULL CHECK (base_version >= 1),
  state            text        NOT NULL CHECK (state IN ('PROPOSED', 'REVIEWING', 'APPROVED', 'APPLIED',
                                                       'REJECTED', 'WITHDRAWN', 'CONFLICT')),
  proposed_by      uuid        NOT NULL REFERENCES users (id),
  details          jsonb       NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  base_details     jsonb       NOT NULL CHECK (jsonb_typeof(base_details) = 'object'),
  impact           jsonb       NOT NULL CHECK (jsonb_typeof(impact) = 'object'),
  note             text        NOT NULL CHECK (length(note) <= 280),
  decided_by       uuid        REFERENCES users (id),
  decision_note    text        CHECK (length(decision_note) BETWEEN 1 AND 280),
  applied_version  integer     CHECK (applied_version >= 2),
  rebased_from     uuid        UNIQUE REFERENCES event_revisions (id),
  created_at       timestamptz NOT NULL,
  decided_at       timestamptz,
  position         bigserial,
  CHECK ((applied_version IS NOT NULL) = (state = 'APPLIED'))
);
CREATE INDEX event_revisions_event ON event_revisions (event_id, created_at DESC);
-- The team's review queue.
CREATE INDEX event_revisions_reviewing ON event_revisions (event_id) WHERE state = 'REVIEWING';
