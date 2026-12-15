export type SqlParam = string | number | null | Uint8Array;
export type SqlRow = Record<string, unknown>;

export interface SqliteExecutor {
  exec(sql: string): void;
  run(sql: string, params?: readonly SqlParam[]): { changes: number; lastInsertRowid: number };
  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]): T | undefined;
  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]): T[];
  transaction<T>(fn: () => T): T;
  close(): void;
}
