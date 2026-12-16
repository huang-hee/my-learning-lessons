-- 大表上把 parts 改成不能为空：拆成三个迁移，每个迁移一个事务。
-- 前两句放在同一个事务里时，第一句拿到的 ACCESS EXCLUSIVE 锁要到提交才放，第二句扫表期间读写一直被挡住。

-- 迁移一：只管以后写入的行，不检查已有的行，不扫表
alter table messages add constraint messages_parts_not_null check (parts is not null) not valid;

-- 迁移二：检查已有的行，扫全表，只拿 SHARE UPDATE EXCLUSIVE 锁
alter table messages validate constraint messages_parts_not_null;

-- 迁移三：有了有效的 CHECK 约束，set not null 跳过扫描；之后这个 CHECK 约束就多余了
alter table messages alter column parts set not null;
alter table messages drop constraint messages_parts_not_null;
