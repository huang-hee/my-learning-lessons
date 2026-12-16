// region session-row
/** 存储层返回的一行。真实的表里往往还有别的列，这里用 [column: string] 表示「可能更多」 */
export interface SessionRow {
  id: string;
  owner_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  [column: string]: unknown;
}

/** 按编号查会话。2.7 会把它扩展成完整的仓储 */
export interface SessionStore {
  get(id: string): Promise<SessionRow | null>;
}
// endregion session-row

/** 内存里的会话，示例和判题用 */
export function memorySessionStore(rows: readonly SessionRow[]): SessionStore {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    get: (id) => Promise.resolve(byId.get(id) ?? null),
  };
}
