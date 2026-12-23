create table runs (
  id text primary key,
  session_id text not null,
  user_id text not null,
  status text not null default 'running'
);

-- 发件箱：要发出去的事件，和业务数据写在同一个事务里
create table outbox (
  id bigint generated always as identity primary key,
  event_id text not null unique,
  session_id text not null,
  user_id text not null,
  type text not null,
  detail text not null,
  sent_at timestamptz
);

create index outbox_unsent on outbox (id) where sent_at is null;

-- 处理过的事件，主键挡住第二次
create table processed_events (
  event_id text primary key,
  processed_at timestamptz not null default now()
);

create table notifications (
  id bigint generated always as identity primary key,
  event_id text not null,
  user_id text not null,
  session_id text not null,
  content text not null,
  created_at timestamptz not null default now()
);

-- 每个用户的未读数
create table inboxes (
  user_id text primary key,
  unread int not null
);
