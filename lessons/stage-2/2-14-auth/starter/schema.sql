-- 本课的表。sessions 是 2.9 的对话会话表（这里只用到前几列），和登录会话 login_sessions 是两回事。
create table users (
  id            text collate "C" primary key,
  username      text not null unique,
  -- 密码的慢哈希（含算法、参数、盐），不存密码原文
  password_hash text not null,
  -- 第三方登录时授权服务器给的用户编号（sub），没有绑定时为空
  oauth_subject text unique
);

create table login_sessions (
  -- 登录会话编号的 SHA-256，不存编号原文：表被读走了，拿到的也不能直接当 Cookie 用
  id_hash    text primary key,
  user_id    text collate "C" not null references users (id) on delete cascade,
  created_at timestamptz not null,
  expires_at timestamptz not null
);

create table sessions (
  id         text collate "C" primary key,
  owner_id   text not null,
  title      text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null,
  updated_at timestamptz not null
);
