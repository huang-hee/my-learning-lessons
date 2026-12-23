-- sessions 和 quotas 沿用 2.9、2.10；jobs 沿用 2.13，新增 cancelled 和 result。
create table sessions (
    id text collate "C" primary key,
    owner_id text not null,
    title text not null check (length(btrim(title)) between 1 and 60),
    created_at timestamptz not null,
    updated_at timestamptz not null
);

create table quotas (
    user_id text primary key,
    remaining integer not null check (remaining >= 0)
);

create table jobs (
    id bigint generated always as identity primary key,
    kind text not null,
    payload jsonb not null,
    priority integer not null default 0,
    status text not null default 'queued'
        check (status in ('queued', 'running', 'done', 'dead', 'cancelled')),
    attempts integer not null default 0,
    max_attempts integer not null check (max_attempts >= 1),
    run_at timestamptz not null,
    lease_token text,
    lease_until timestamptz,
    last_error text,
    created_at timestamptz not null,
    finished_at timestamptz,
    result text
);

create index jobs_ready_idx on jobs (priority desc, run_at, id) where status = 'queued';
create index jobs_lease_idx on jobs (lease_until) where status = 'running';

-- region steps
create table job_steps (
    job_id bigint not null references jobs (id) on delete cascade,
    position integer not null,
    document text not null,
    summary text,
    primary key (job_id, position)
);
-- endregion steps
