// 两条慢查询：indexes.sql 要让它们不扫全表、不单独排序。判题用的就是这两条，不要改这个文件。

// region slow-queries
/** 打开一个会话时先加载最近的 limit 条消息（1.12 的长对话就是这样分批加载的） */
export const RECENT_MESSAGES = `
  SELECT id, session_id, role, content, created_at
  FROM messages
  WHERE session_id = $1
  ORDER BY created_at DESC, id DESC
  LIMIT $2`;

/** 会话列表的下一页：2.9 的 listByOwner 带游标时发出的查询 */
export const SESSIONS_PAGE = `
  SELECT id, owner_id, title, created_at, updated_at
  FROM sessions
  WHERE owner_id = $1 AND (updated_at, id) < ($2, $3)
  ORDER BY updated_at DESC, id DESC
  LIMIT $4`;
// endregion slow-queries
