-- 第 ① 步，先加：加上新列 parts，旧列 content 改成可以为空。
-- 两条都只改表的定义、不重写数据，锁表的时间很短。旧版代码照常读写 content，
-- 新版代码可以开始两列都写。parts 不加默认值、不加 not null：旧版写进来的行 parts 为空，新版据此退回去读 content。
alter table messages add column parts jsonb;
alter table messages alter column content drop not null;
