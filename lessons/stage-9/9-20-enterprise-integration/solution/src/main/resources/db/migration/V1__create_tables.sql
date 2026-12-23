-- region approvals
-- 申请单。status 是谁也不能跳步的主状态，sync_* 记录企业系统那边进行到哪里
create table approvals (
  id text primary key,
  ticket_id text not null,
  title text not null,
  applicant text not null,
  -- 创建时的幂等键，同一个人的同一个键只能有一张申请单
  idempotency_key text not null,
  status text not null
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  reason text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  external_id text,
  sync_status text not null default 'none'
    check (sync_status in
      ('none', 'pending', 'accepted', 'completed', 'failed')),
  -- 已经应用过的最新一次更新的序号
  sync_seq int not null default 0,
  unique (applicant, idempotency_key),
  check (decided_by <> applicant)
);

create index approvals_pending on approvals (expires_at)
  where status = 'pending';
-- endregion approvals

-- region outbox
-- 发件箱：要告诉企业系统的事件，和申请单的状态写在同一个事务里
create table outbox (
  id bigint generated always as identity primary key,
  event_id text not null unique,
  approval_id text not null references approvals (id),
  -- 要发送的 JSON 原文，重试时一个字节都不变
  payload text not null,
  status text not null default 'pending'
    check (status in ('pending', 'retry_wait', 'delivered', 'dead_letter')),
  -- 发送过几次；领取时加一，写结局时用它认出是不是自己领的那次
  attempts int not null default 0,
  -- 其中有几次要计数，满了就进死信；领取时先加一，写结局时把不该计的还回去
  failures int not null default 0,
  created_at timestamptz not null,
  next_attempt_at timestamptz not null,
  last_error text
);

create index outbox_due on outbox (next_attempt_at)
  where status in ('pending', 'retry_wait');
-- endregion outbox

-- region inbox
-- 收件箱：收到过的回调，主键挡住第二次
create table inbox (
  event_id text primary key,
  approval_id text not null,
  external_id text not null,
  status text not null,
  sequence int not null,
  received_at timestamptz not null,
  processed_at timestamptz,
  -- applied 已应用，stale 来晚了，unknown 没有这张申请单
  outcome text
);

create index inbox_waiting on inbox (received_at) where processed_at is null;
-- endregion inbox

-- region audit
-- 审计：只追加，不修改
create table audit (
  id bigint generated always as identity primary key,
  approval_id text not null,
  actor text not null,
  action text not null,
  detail text not null,
  request_id text,
  at timestamptz not null
);

create index audit_by_approval on audit (approval_id, id);
-- endregion audit
