import { createRequire } from 'node:module';
import { buildAddon } from './build-addon.mjs';

const loadNative = createRequire(import.meta.url);
const { lookupLimit } = loadNative(buildAddon());

function show(label, bytes) {
  try {
    console.log(`${label} => ${lookupLimit(bytes)} 元/晚`);
  } catch (error) {
    console.log(`${label} => ${error.code}`);
  }
}

console.log('① 精确匹配资料库、文档与版本');
for (const key of [
  'travel/expense-policy@v1',
  'travel/expense-policy@v2',
  'finance/expense-policy@v2',
]) {
  show(key, Buffer.from(key));
}

console.log('② 验证原始字节');
show('坏 UTF-8', Buffer.from([0xff]));
show('65 字节', Buffer.alloc(65, 0x61));
show('未知版本', Buffer.from('travel/expense-policy@v3'));

console.log('③ 使用视图并继续调用');
const packet = Buffer.from('!travel/expense-policy@v2?');
show('只读中间这段', packet.subarray(1, -1));
show('共享缓冲区', new Uint8Array(new SharedArrayBuffer(25)));
