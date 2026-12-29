import { copyFile, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = await mkdtemp(join(tmpdir(), 'mll-5-17-data-'));
const file = join(directory, 'notes.json');
const save = (value) => writeFile(file, JSON.stringify(value));

// #region migrate
/** 每一步只管从一个版本到下一个版本，按顺序走 */
const migrations = {
  1: (data) => ({ ...data, format: 2, notes: data.notes.map((text) => ({ text, tags: [] })) }),
  2: (data) => ({ ...data, format: 3, savedBy: data.savedBy.trim() }),
};

async function openNotes(supported) {
  let data = JSON.parse(await readFile(file, 'utf8'));
  // 旧程序遇到新格式：只说打不开，绝不覆盖
  if (data.format > supported) return `格式 ${data.format} 太新，请更新应用`;
  if (data.format === supported) return data;

  await copyFile(file, `${file}.v${data.format}`);
  while (data.format < supported) data = migrations[data.format](data);
  // 全部转换成功才换上去
  await writeFile(`${file}.tmp`, JSON.stringify(data));
  await rename(`${file}.tmp`, file);
  return data;
}
// #endregion migrate

try {
  // #region story
  await save({ format: 1, notes: ['住宿 650 元'] });
  console.log('1.9.0 打开：', await openNotes(1));
  console.log('1.10.0 打开：', JSON.stringify(await openNotes(2)));
  console.log('退回 1.9.0：', await openNotes(1));

  // 格式 2 里没有 savedBy，这一步会抛异常
  await openNotes(3).catch((error) => console.log('1.11.0 打开：', error.constructor.name));
  console.log('文件还是格式', JSON.parse(await readFile(file, 'utf8')).format);
  console.log('目录里：', (await readdir(directory)).join('  '));
  // #endregion story
} finally {
  await rm(directory, { recursive: true, force: true });
}
