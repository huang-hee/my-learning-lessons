-- 会话与消息的表结构。判题和示例会在一个空库里执行整个文件。
-- 列和类型已经定好；第 1 步给它们加上约束：标题的长度、角色的取值、消息必须属于存在的会话。

-- 编号列用 collate "C"：排序和比较按字符编码（二进制）进行，和 JavaScript 比较字符串的结果一致，
-- 不受库的默认排序规则影响。
create table sessions (
  id         text collate "C" primary key,
  owner_id   text not null,
  title      text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table messages (
  id         text collate "C" primary key,
  session_id text collate "C" not null,
  role       text not null,
  content    text not null,
  created_at timestamptz not null
);
