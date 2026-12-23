// 首屏要下载什么，最大的几个模块是谁带进来的。
//   node dev/bundle-report.ts [代码目录] [--budget <KB>]
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { bundle, duplicates } from './build.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { budget: { type: 'string' }, alias: { type: 'string', multiple: true } },
});
const root = resolve(positionals[0] ?? `${import.meta.dirname}/../solution`);
const alias = Object.fromEntries(
  (values.alias ?? []).map((pair) => {
    const [name = '', path = ''] = pair.split('=');
    return [name, resolve(path)];
  }),
);
const { chunks, importPath } = await bundle(root, { alias });
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

for (const initial of [true, false]) {
  const group = chunks.filter((chunk) => chunk.initial === initial);
  if (group.length === 0) continue;
  const sum = (field: 'bytes' | 'gzip') => group.reduce((total, chunk) => total + chunk[field], 0);
  console.log(
    `${initial ? '首屏' : '用到才下载'}：${group.length} 个文件，${kb(sum('bytes'))}，gzip 后 ${kb(sum('gzip'))}`,
  );
  // region packages
  // 同一个包、同一条带进来的路合在一起。体积是压缩前的，只用来比大小
  const sums = new Map<string, number>();
  for (const { id, bytes } of group.flatMap((chunk) => chunk.modules)) {
    const own = (importPath(id) ?? []).filter((step) => step.startsWith('src/'));
    const name = id.split('/', id.startsWith('@') ? 2 : 1).join('/');
    const line = id.startsWith('src/') ? '自己的代码' : [name, ...own.toReversed()].join(' ← ');
    sums.set(line, (sums.get(line) ?? 0) + bytes);
  }
  for (const [line, bytes] of [...sums].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    console.log(`  ${kb(bytes).padStart(9)}  ${line}`);
  }
  // endregion packages
}

for (const { name, copies } of duplicates(chunks)) {
  const each = copies.map(({ version, bytes }) => `${version}（${kb(bytes)}）`);
  console.log(`装了 ${copies.length} 份的包：${name} ${each.join('、')}`);
}

// region budget
if (values.budget) {
  const limit = Number(values.budget);
  const used = chunks
    .filter((chunk) => chunk.initial)
    .reduce((total, chunk) => total + chunk.gzip / 1024, 0);
  console.log(`\n首屏预算 ${limit} KB，现在 ${used.toFixed(1)} KB`);
  if (used > limit) {
    console.log('超出预算，构建不通过');
    process.exitCode = 1;
  }
}
// endregion budget
