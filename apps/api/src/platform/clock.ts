/**
 * The API's "now" (docs/03 virtual clock). In production it is the wall clock. With the development
 * simulation module on (SIMULATION=1, refused in production), POST /sim/clock/advance moves it forward
 * so time-based rules (booking expiry, substitution time limits, scheduled windows) can be shown
 * without waiting. The offset is stored in the database (sim_state, ADR-031) so every API instance
 * agrees; this module holds the copy the current request read, refreshed by the simulation middleware
 * (simulation/simulation.ts) before each request, so the rules can read "now" without waiting.
 */
let offsetMinutes = 0;

export const clock = {
  nowMs: () => Date.now() + offsetMinutes * 60_000,
  now: () => new Date(clock.nowMs()),
  iso: () => clock.now().toISOString(),
  offsetMinutes: () => offsetMinutes,
  advance(minutes: number) {
    offsetMinutes += minutes;
  },
  reset() {
    offsetMinutes = 0;
  },
  /** Takes the offset read from the database. */
  set(minutes: number) {
    offsetMinutes = minutes;
  },
};

export const iso = () => clock.iso();
