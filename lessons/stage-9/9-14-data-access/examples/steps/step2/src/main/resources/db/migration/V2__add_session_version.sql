-- 改名时用来发现冲突；已有的会话从 0 开始
alter table sessions add column version integer not null default 0;

-- 取一个会话的消息、取最后一条消息都用它
create index messages_session_created_idx
  on messages (session_id, created_at, id);
