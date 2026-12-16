-- pnpm lesson demo 2.9 的示例数据：3 个用户、7 个会话、16 条消息
insert into sessions (id, owner_id, title, created_at, updated_at) values
  ('ses_trip',    'user_1', '五一去哪玩',           '2026-04-20T08:00:00Z', '2026-04-20T08:00:00Z'),
  ('ses_book',    'user_1', '《置身事内》读书笔记', '2026-04-21T09:00:00Z', '2026-04-25T10:00:00Z'),
  ('ses_cook',    'user_1', '番茄炒蛋怎么做',       '2026-04-22T12:00:00Z', '2026-04-22T12:00:00Z'),
  ('ses_weekly',  'user_2', '周报',                 '2026-04-24T01:00:00Z', '2026-04-24T01:00:00Z'),
  ('ses_sql',     'user_2', 'SQL 入门',             '2026-04-25T02:00:00Z', '2026-04-25T02:00:00Z'),
  ('ses_empty',   'user_2', '还没开始聊的会话',     '2026-04-26T03:00:00Z', '2026-04-26T03:00:00Z'),
  ('ses_english', 'user_3', '英语口语练习',         '2026-04-23T07:00:00Z', '2026-04-23T07:00:00Z');

insert into messages (id, session_id, role, content, created_at) values
  ('msg_01', 'ses_trip',    'user',      '五一想出去玩三天，预算两千',     '2026-04-20T08:00:10Z'),
  ('msg_02', 'ses_trip',    'assistant', '可以考虑周边的古镇或者海边',     '2026-04-20T08:00:20Z'),
  ('msg_03', 'ses_trip',    'user',      '海边吧，怎么安排',               '2026-04-27T21:00:00Z'),
  ('msg_04', 'ses_trip',    'assistant', '第一天到达后先去……',             '2026-04-27T21:00:15Z'),
  ('msg_05', 'ses_book',    'user',      '帮我总结第一章',                 '2026-04-21T09:00:10Z'),
  ('msg_06', 'ses_book',    'assistant', '第一章讲的是地方政府的……',       '2026-04-21T09:00:40Z'),
  ('msg_07', 'ses_cook',    'user',      '先放蛋还是先放番茄',             '2026-04-22T12:00:05Z'),
  ('msg_08', 'ses_cook',    'assistant', '先炒蛋，盛出来，再炒番茄',       '2026-04-22T12:00:12Z'),
  ('msg_09', 'ses_weekly',  'user',      '这周做了会话列表和分页',         '2026-04-24T01:00:30Z'),
  ('msg_10', 'ses_weekly',  'assistant', '本周完成：1. 会话列表……',        '2026-04-24T01:01:00Z'),
  ('msg_11', 'ses_sql',     'user',      'LEFT JOIN 和 JOIN 有什么区别',   '2026-04-25T02:00:30Z'),
  ('msg_12', 'ses_sql',     'assistant', 'JOIN 只保留两边都对得上的行……', '2026-04-25T02:01:00Z'),
  ('msg_13', 'ses_sql',     'user',      'NULL 为什么不等于 NULL',         '2026-04-28T06:00:00Z'),
  ('msg_14', 'ses_sql',     'assistant', '因为 NULL 表示「未知」……',      '2026-04-28T06:00:20Z'),
  ('msg_15', 'ses_english', 'user',      'How was your weekend?',          '2026-04-23T07:00:10Z'),
  ('msg_16', 'ses_english', 'assistant', 'It was great, thanks!',          '2026-04-23T07:00:15Z');
