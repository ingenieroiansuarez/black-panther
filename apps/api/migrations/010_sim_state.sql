-- M6.7 serverless hosting (ADR-031): the development simulation's state lives in the database, not
-- in one process, so every API instance reads the same virtual clock and pending faults, and an
-- instance notices a reset another instance made. The /sim reset keeps sim_state (and bumps the
-- journal epoch); it empties sim_faults with every other table.
CREATE TABLE sim_state (
  id                    smallint  PRIMARY KEY CHECK (id = 1),
  clock_offset_minutes  integer   NOT NULL DEFAULT 0,
  journal_epoch         integer   NOT NULL DEFAULT 0
);
INSERT INTO sim_state (id) VALUES (1);

CREATE TABLE sim_faults (
  id    bigserial  PRIMARY KEY,
  kind  text       NOT NULL CHECK (kind IN ('NEXT_REQUEST_TIMEOUT', 'STOCK_DROP'))
);
