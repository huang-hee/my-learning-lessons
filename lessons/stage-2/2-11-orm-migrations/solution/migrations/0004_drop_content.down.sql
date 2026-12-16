-- 撤销第 ③ 步：加回 content，用 parts 里的文字填上。能撤销，是因为数据都还在 parts 里。
alter table messages add column content text;
update messages
set content = coalesce(
  (select string_agg(part ->> 'text', '' order by ord)
   from jsonb_array_elements(parts) with ordinality as p (part, ord)
   where part ->> 'type' = 'text'),
  '');
alter table messages alter column parts drop not null;
