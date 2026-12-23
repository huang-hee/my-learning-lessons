create table sessions (
  id         text collate "C" primary key,
  owner_id   text not null,
  title      text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null,
  -- 最近一次有新消息的时间
  updated_at timestamptz not null
);

create table messages (
  id         text collate "C" primary key,
  session_id text collate "C" not null references sessions (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  created_at timestamptz not null
);
