create table runs (
  id         text primary key,
  status     text not null default 'running',
  last_seq   integer not null default 0,
  note_count integer not null default 0
);

create table messages (
  id      integer generated always as identity primary key,
  run_id  text not null references runs (id),
  role    text not null,
  content text not null check (content <> '')
);

-- 同一次运行的事件按 seq 排，从 1 开始，中间不缺号
create table events (
  run_id text not null references runs (id),
  seq    integer not null,
  type   text not null,
  data   text not null check (length(data) <= 2000),
  primary key (run_id, seq)
);

create table notes (
  id     integer generated always as identity primary key,
  run_id text not null references runs (id),
  title  text not null,
  body   text not null check (body <> '')
);
