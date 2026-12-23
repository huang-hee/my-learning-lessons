import { createRequire } from 'node:module';
import { buildAddon } from './build-addon.mjs';

const loadNative = createRequire(import.meta.url);
const { lookupLimit, openPolicy, policyLabel, closePolicy } = loadNative(buildAddon());

function show(label, run) {
  try {
    console.log(`${label} => ${run()}`);
  } catch (error) {
    console.log(`${label} => ${error.code ?? error.message}`);
  }
}

console.log('① 精确匹配资料库、文档与版本');
for (const key of [
  'travel/expense-policy@v1',
  'travel/expense-policy@v2',
  'finance/expense-policy@v2',
]) {
  show(key, () => lookupLimit(Buffer.from(key)));
}

console.log('② 失败变成带 code 的 JS 异常');
show('坏 UTF-8', () => lookupLimit(Buffer.from([0xff])));
show('65 字节', () => lookupLimit(Buffer.alloc(65, 0x61)));
show('未知版本', () => lookupLimit(Buffer.from('travel/expense-policy@v3')));
show('共享缓冲区', () => lookupLimit(new Uint8Array(new SharedArrayBuffer(25))));
show('会 panic 的坏记录', () => lookupLimit(Buffer.from('travel/expense-policy@v0')));

console.log('③ 只读视图覆盖的那一段');
const packet = Buffer.from('!travel/expense-policy@v2?');
show('packet.subarray(1, -1)', () => lookupLimit(packet.subarray(1, -1)));

console.log('④ 句柄指向 Rust 拥有的内存');
let policy;
show('打开', () => {
  policy = openPolicy(Buffer.from('travel/expense-policy@v2'));
  return typeof policy;
});
show('读文字', () => policyLabel(policy));
show('关闭', () => closePolicy(policy));
show('关闭后再读', () => policyLabel(policy));
show('传入普通对象', () => policyLabel({}));
