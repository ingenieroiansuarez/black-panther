import pg from "pg";

/** Anything that runs a parameterized query: the Database (autocommit) or a transaction client. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<pg.QueryResult<R>>;
}

/** The API's only handle on PostgreSQL. Modules get a client inside a transaction, never the pool. */
export class Database {
  readonly pool: pg.Pool;

  /**
   * `onIdleError` receives errors from idle pooled connections (a database restart, a dropped socket).
   * Without a listener, Node would treat them as uncaught and stop the process; with one, the broken
   * client is discarded, readiness reports 503, and the pool reconnects when the database is back.
   */
  constructor(connectionString: string, onIdleError: (e: Error) => void = () => undefined) {
    this.pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
    this.pool.on("error", onIdleError);
  }

  query<R extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    return this.pool.query<R>(sql, params);
  }

  /** Runs fn in one transaction: everything it writes commits together or not at all. */
  async tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  close() {
    return this.pool.end();
  }
}
