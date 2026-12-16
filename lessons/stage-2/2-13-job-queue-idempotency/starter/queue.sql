-- 任务队列和幂等记录。判题和示例在 schema.sql、indexes.sql 之后执行这个文件。

create table jobs (
  id           bigint generated always as identity primary key,
  kind         text not null,
  payload      jsonb not null,
  -- 数字大的先做
  priority     integer not null default 0,
  -- queued：排队中；running：被某个消费者领走，租约到期前别人领不到；done：完成；dead：进了死信
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  -- 被领走过几次；到 max_attempts 还没成功就进死信
  attempts     integer not null default 0,
  max_attempts integer not null check (max_attempts >= 1),
  -- 这个时间之后才能被领：延迟任务、退避重试都靠它
  run_at       timestamptz not null,
  -- 租约：领走时生成的随机令牌和到期时间；完成、续租、报告失败都要带着令牌
  lease_token  text,
  lease_until  timestamptz,
  last_error   text,
  created_at   timestamptz not null,
  finished_at  timestamptz
);

-- 领任务时只看排队中的，按 优先级、到点时间、入队顺序 找第一个
create index jobs_ready_idx on jobs (priority desc, run_at, id) where status = 'queued';
-- 找租约到期的任务
create index jobs_lease_idx on jobs (lease_until) where status = 'running';

-- 处理过的幂等键：主键保证同一个键只能插入一次
create table idempotency_keys (
  key        text primary key,
  created_at timestamptz not null
);
