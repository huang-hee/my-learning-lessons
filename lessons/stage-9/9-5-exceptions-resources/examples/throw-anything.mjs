// JS 什么值都能 throw，catch 拿到的东西没有类型
function load(id) {
  if (id === '') throw 'id 是空的';
  if (id === 'gone') throw { code: 404 };
  throw new Error(`读取 ${id} 失败`, { cause: new Error('连接断开') });
}

for (const id of ['', 'gone', 'travel']) {
  try {
    load(id);
  } catch (error) {
    console.log(typeof error, error?.message, error?.cause?.message);
  }
}
