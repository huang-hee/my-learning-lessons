-- 第 ③ 步，最后删：旧版代码已经全部下线、所有行都有了 parts，才删掉 content。
alter table messages alter column parts set not null;
alter table messages drop column content;
