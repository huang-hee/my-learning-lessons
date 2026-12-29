// 代码切得回去，表结构切不回去
import { DatabaseSync } from 'node:sqlite';

const v1 = {
  write: (db: DatabaseSync) => db.exec(`insert into replies (content) values ('v1 写的')`),
  read: (db: DatabaseSync) => db.prepare('select content from replies').all(),
};

function tryV1(db: DatabaseSync): string {
  try {
    v1.write(db);
    return `正常，读到 ${JSON.stringify(v1.read(db).map((row) => row['content']))}`;
  } catch (error) {
    return `出错：${(error as Error).message}`;
  }
}

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('create table replies (content text not null)');
  v1.write(db);
  return db;
}

// region rename
// 写法一：和 v2 一起上线，直接改列名
const renamed = freshDb();
renamed.exec('alter table replies rename column content to body');
renamed.exec(`insert into replies (body) values ('v2 写的')`);
console.log(`直接改列名，切回 v1：${tryV1(renamed)}`);
// endregion rename

// region expand
// 写法二：先加新列，v2 两列都写，旧列等 v1 不会再回来时才删
const expanded = freshDb();
expanded.exec('alter table replies add column body text');
expanded.exec(`insert into replies (content, body) values ('v2 写的', 'v2 写的')`);
console.log(`先加后删，切回 v1：${tryV1(expanded)}`);
// endregion expand
