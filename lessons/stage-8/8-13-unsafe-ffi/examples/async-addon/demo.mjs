import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const here = import.meta.dirname;
execFileSync('cargo', ['build', '--locked', '--quiet', '--release'], {
  cwd: here,
  stdio: 'inherit',
});
const file = process.platform === 'darwin' ? 'libasync_addon.dylib' : 'libasync_addon.so';
const native = { exports: {} };
process.dlopen(native, join(here, 'target/release', file));
const { describe, countSync, countAsync } = native.exports;

console.log('返回对象：', describe());

async function whileCounting(label, count) {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  const total = await count();
  clearInterval(timer);
  console.log(`${label}：${total} 个素数，期间定时器${ticks > 0 ? '照常触发' : '一次都没触发'}`);
}

await whileCounting('主线程上算', countSync);
await whileCounting('工作线程上算', countAsync);
