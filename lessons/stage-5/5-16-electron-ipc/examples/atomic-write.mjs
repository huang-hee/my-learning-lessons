// 写到一半程序没了：直接覆盖和「先写临时文件再改名」各剩下什么
import { spawnSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withScratch } from './scratch.mjs';

// #region crash
const writers = {
  直接覆盖: `
    const fd = fs.openSync(file, 'w');
    fs.writeSync(fd, '新的核对记录：住宿每晚');
    process.exit(1); // 还差后半句`,
  先写临时文件: `
    const fd = fs.openSync(file + '.tmp', 'wx');
    fs.writeSync(fd, '新的核对记录：住宿每晚');
    process.exit(1); // 还差后半句，也没有改名`,
};
// #endregion crash

await withScratch(async (directory) => {
  for (const [name, code] of Object.entries(writers)) {
    const file = join(directory, `${name}.md`);
    await writeFile(file, '旧的核对记录：住宿每晚最高 500 元');
    spawnSync(process.execPath, [
      '-e',
      `const fs = require('fs'); const file = process.argv[1];${code}`,
      file,
    ]);
    console.log(`${name}：文件内容是「${await readFile(file, 'utf8')}」`);
  }
  console.log('目录里剩下：' + (await readdir(directory)).sort().join('、'));
});
