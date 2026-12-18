import type { Database } from "../db/database";
import { clock } from "../platform/clock";
import { Simulation } from "./simulation";

/**
 * A fake database whose clock reads wait until released, so a read can start before an advance or
 * a reset and finish after it, as concurrent requests on one serverless instance can.
 */
function slowReads(state: { epoch: number; offset: number }) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const db = {
    async query(sql: string) {
      if (sql.startsWith("DELETE FROM sim_faults")) return { rows: [], rowCount: 0 };
      if (sql.includes("journal_epoch = journal_epoch + 1")) return { rows: [{ epoch: state.epoch + 1 }] };
      if (sql.includes("clock_offset_minutes = clock_offset_minutes +"))
        return { rows: [{ epoch: state.epoch, offset: state.offset + 30 }] };
      const read = { ...state, taken: 0 };
      await gate;
      return { rows: [read] };
    },
  } as unknown as Database;
  return { db, release: () => release() };
}

describe("the simulation clock on one instance", () => {
  afterEach(() => clock.reset());

  it("is not moved back by a read that started before an advance", async () => {
    const { db, release } = slowReads({ epoch: 0, offset: 0 });
    const sim = new Simulation(true, db);
    const stale = sim.sync();
    expect(await sim.advance(30)).toBe(30);
    release();
    await stale;
    expect(clock.offsetMinutes()).toBe(30);
  });

  it("is not moved off the wall clock by a read that started before a reset", async () => {
    const { db, release } = slowReads({ epoch: 0, offset: 90 });
    const sim = new Simulation(true, db);
    const stale = sim.sync();
    await sim.reset();
    release();
    await stale;
    expect(clock.offsetMinutes()).toBe(0);
  });
});
