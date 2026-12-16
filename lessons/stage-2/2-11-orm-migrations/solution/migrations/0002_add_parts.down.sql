-- 撤销第 ① 步：删掉 parts。只存在 parts 里的内容（比如图片）跟着一起没了，回不来。
-- content 改回不能为空之前，先把只写了 parts 的行补上文字。
update messages
set content = coalesce(
  (select string_agg(part ->> 'text', '' order by ord)
   from jsonb_array_elements(parts) with ordinality as p (part, ord)
   where part ->> 'type' = 'text'),
  '')
where content is null;
alter table messages alter column content set not null;
alter table messages drop column parts;
