import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './schema.ts';
import type { SqliteExecutor, SqlParam, SqlRow } from './sqlite-types.ts';

export type { SqliteExecutor, SqlParam, SqlRow } from './sqlite-types.ts';

export class NodeSqliteExecutor implements SqliteExecutor {
  private readonly db: DatabaseSync;
  private inTransaction = false;

  constructor(filename: string = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  initSchema(): void {
    this.db.exec(SCHEMA_SQL);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: readonly SqlParam[] = []): { changes: number; lastInsertRowid: number } {
    const stmt = this.db.prepare(sql);
    const res = stmt.run(...params);
    return {
      changes: Number(res.changes),
      lastInsertRowid: Number(res.lastInsertRowid),
    };
  }

  get<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlParam[] = []): T | undefined {
    const stmt = this.db.prepare(sql);
    return stmt.get(...params) as T | undefined;
  }

  all<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlParam[] = []): T[] {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as T[];
  }

  transaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if connection closed
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  close(): void {
    this.db.close();
  }
}
