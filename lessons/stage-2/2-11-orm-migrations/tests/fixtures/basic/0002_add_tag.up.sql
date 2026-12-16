alter table notes add column tag text not null default '默认';
update gate set hits = hits + 1 where id = 1;
