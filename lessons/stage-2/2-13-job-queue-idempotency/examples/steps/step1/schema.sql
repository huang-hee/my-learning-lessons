-- 来自 2.10 的 schema.sql，原样带来。
-- 2.9 的会话与消息表，加上额度表。判题和示例会在一个空库里执行整个文件。

-- 编号列用 collate "C"：排序和比较按字符编码（二进制）进行，和 JavaScript 比较字符串的结果一致，
-- 不受库的默认排序规则影响。
create table sessions (
  id         text collate "C" primary key,
  owner_id   text not null,
  -- 去掉首尾空白后 1～60 个字符；服务层也会检查，这里是最后一道防线
  title      text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table messages (
  id         text collate "C" primary key,
  -- 必须指向存在的会话；删除会话时，它的消息一起删除
  session_id text collate "C" not null references sessions (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  created_at timestamptz not null
);

-- 每个用户还剩几次额度；扣到 0 为止，不能为负
create table quotas (
  user_id   text primary key,
  remaining integer not null check (remaining >= 0)
);
