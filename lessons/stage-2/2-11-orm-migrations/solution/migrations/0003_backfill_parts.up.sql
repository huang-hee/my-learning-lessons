-- 第 ② 步，再回填：旧版代码写的行只有 content，按新格式补上 parts。
-- 只补 parts 为空的行，新版代码已经写过 parts 的行不动。
update messages
set parts = jsonb_build_array(jsonb_build_object('type', 'text', 'text', content))
where parts is null;
