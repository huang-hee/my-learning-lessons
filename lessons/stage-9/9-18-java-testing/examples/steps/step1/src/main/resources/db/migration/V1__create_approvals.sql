create table approvals (
  id text primary key,
  run_id text not null,
  owner_id text not null,
  tool text not null,
  status text not null check (status in ('PENDING', 'APPROVED', 'DENIED')),
  expires_at timestamptz not null
);

create index approvals_pending on approvals (owner_id, expires_at) where status = 'PENDING';
