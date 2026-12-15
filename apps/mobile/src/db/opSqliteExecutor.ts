import { open, type DB } from '@op-engineering/op-sqlite';
import {
  SCHEMA_SQL,
  splitSqlStatements,
  type SqliteExecutor,
  type SqlParam,
  type SqlRow,
} from '../../../../packages/domain/src/mobile';

/**
 * SQLCipher-backed SqliteExecutor for React Native (`@op-engineering/op-sqlite`).
 * Encryption key MUST be retrieved from Android Keystore / iOS Keychain — never hardcoded.
 */
export class OpSqliteExecutor implements SqliteExecutor {
  private readonly db: DB;
  private inTransaction = false;
  private closed = false;

  constructor(config: { name: string; encryptionKey: string }) {
    if (!config.encryptionKey || config.encryptionKey.length < 16) {
      throw new Error('SQLCipher encryptionKey (>= 16 chars derived via PBKDF2-SHA256) is required');
    }
    if (/['\r\n\0]/.test(config.encryptionKey)) {
      throw new Error('SQLCipher encryptionKey contains invalid characters');
    }
    this.db = open({
      name: config.name,
      encryptionKey: config.encryptionKey,
    });
    try {
      this.db.executeSync('PRAGMA busy_timeout = 5000;');
      this.db.executeSync('PRAGMA foreign_keys = ON;');
      // Force immediate SQLCipher page-1 HMAC verification before any DDL/bootstrap!
      this.db.executeSync('SELECT count(*) FROM sqlite_master;');
    } catch (err) {
      this.close();
      throw err;
    }
  }

  initSchema(): void {
    const statements = splitSqlStatements(SCHEMA_SQL);
    const pragmas: string[] = [];
    const ddl: string[] = [];
    for (const stmt of statements) {
      if (/^PRAGMA\b/i.test(stmt)) {
        pragmas.push(stmt);
      } else {
        ddl.push(stmt);
      }
    }
    for (const pragma of pragmas) {
      this.db.executeSync(`${pragma};`);
    }
    this.transaction(() => {
      for (const stmt of ddl) {
        this.db.executeSync(`${stmt};`);
      }
    });
  }

  exec(sql: string): void {
    this.db.executeSync(sql);
  }

  run(sql: string, params: readonly SqlParam[] = []): { changes: number; lastInsertRowid: number } {
    const res = this.db.executeSync(sql, [...params]);
    return {
      changes: res.rowsAffected ?? 0,
      lastInsertRowid: res.insertId ?? 0,
    };
  }

  get<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlParam[] = []): T | undefined {
    const res = this.db.executeSync(sql, [...params]);
    return res.rows[0] as T | undefined;
  }

  all<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlParam[] = []): T[] {
    const res = this.db.executeSync(sql, [...params]);
    return res.rows as T[];
  }

  transaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.db.executeSync('BEGIN IMMEDIATE;');
    this.inTransaction = true;
    try {
      const result = fn();
      this.db.executeSync('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.executeSync('ROLLBACK;');
      } catch {
        // ignore rollback failure
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
