-- 来自 2.10 的 indexes.sql，原样带来。
-- 给 src/slow-queries.ts 里的两条慢查询加索引。判题在建好表之后执行这个文件。

-- 某个会话最近的消息：先按 session_id 定位，同一会话内已经按 (created_at, id) 排好，倒着读 limit 条就是答案
create index messages_session_created_idx on messages (session_id, created_at, id);

-- 某个用户的会话列表下一页：先按 owner_id 定位，再按 (updated_at, id) 从游标处倒着读
create index sessions_owner_updated_idx on sessions (owner_id, updated_at, id);
