type Fields = Record<string, string | number | boolean | null | undefined | string[]>;

/** Structured JSON logs, one object per line (docs/12 "Observability"). Callers pass ids and counts, never personal data. */
export class Logger {
  constructor(private readonly write: (line: string) => void = (l) => process.stdout.write(l + "\n")) {}

  info(msg: string, fields: Fields = {}) {
    this.emit("info", msg, fields);
  }
  error(msg: string, fields: Fields = {}) {
    this.emit("error", msg, fields);
  }
  private emit(level: string, msg: string, fields: Fields) {
    this.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }));
  }
}
