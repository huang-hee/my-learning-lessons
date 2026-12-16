-- 会话服务的表结构。sessions、messages、quotas 出自 2.9、2.10，idempotency_keys 是这一节加的。

create table sessions (
  id         text collate "C" primary key,
  owner_id   text not null,
  title      text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table messages (
  id         text collate "C" primary key,
  session_id text collate "C" not null references sessions (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  created_at timestamptz not null
);

-- 每个用户还能发几条消息
create table quotas (
  user_id   text primary key,
  remaining integer not null check (remaining >= 0)
);

-- 用过的 Idempotency-Key：同一个用户的同一个键只生效一次。
-- 先占住键、再写消息，所以 message_id 不加外键
create table idempotency_keys (
  owner_id   text not null,
  key        text not null,
  message_id text collate "C" not null,
  primary key (owner_id, key)
);
