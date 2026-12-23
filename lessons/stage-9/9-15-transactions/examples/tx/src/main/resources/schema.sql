create table if not exists runs (
  id     text primary key,
  status text not null
);

create table if not exists events (
  id     integer generated always as identity primary key,
  run_id text not null references runs (id),
  type   text not null check (type <> '')
);
