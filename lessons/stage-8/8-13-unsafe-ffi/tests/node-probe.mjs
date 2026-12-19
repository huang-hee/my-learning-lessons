import { createRequire } from 'node:module';
import { buildAddon } from '../build-addon.mjs';

const loadNative = createRequire(import.meta.url);

const travel = Buffer.from('travel/expense-policy@v2');
const finance = Buffer.from('finance/expense-policy@v2');

try {
  const { lookupLimit } = loadNative(buildAddon());
  if (process.argv[2] === 'values') {
    const packet = Buffer.from('!travel/expense-policy@v2?');
    const view = new Uint8Array(packet.buffer, packet.byteOffset + 1, packet.length - 2);
    console.log(
      [
        'v1=' + lookupLimit(Buffer.from('travel/expense-policy@v1')),
        'v2=' + lookupLimit(travel),
        'finance=' + lookupLimit(finance),
        'view=' + lookupLimit(view),
      ].join(' '),
    );
  } else {
    const shared = new Uint8Array(new SharedArrayBuffer(travel.length));
    shared.set(travel);
    const detached = Uint8Array.from(travel);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const expected = [
      ['未传参数', [], 'ERR_POLICY_ARGUMENT'],
      ['多传参数', [travel, travel], 'ERR_POLICY_ARGUMENT'],
      ['字符串', [travel.toString()], 'ERR_POLICY_ARGUMENT'],
      ['Uint16Array', [new Uint16Array([1, 2])], 'ERR_POLICY_ARGUMENT'],
      ['共享字节视图', [shared], 'ERR_POLICY_ARGUMENT'],
      ['已分离视图', [detached], 'ERR_POLICY_UNKNOWN'],
      ['空输入', [Buffer.alloc(0)], 'ERR_POLICY_UNKNOWN'],
      ['坏 UTF-8', [Buffer.from([0xff])], 'ERR_POLICY_UTF8'],
      ['刚好 64 字节', [Buffer.alloc(64, 0x61)], 'ERR_POLICY_UNKNOWN'],
      ['超过 64 字节', [Buffer.from('差'.repeat(22))], 'ERR_POLICY_TOO_LONG'],
      ['超长且包含坏字节', [Buffer.alloc(65, 0xff)], 'ERR_POLICY_TOO_LONG'],
      ['未知版本', [Buffer.from('travel/expense-policy@v3')], 'ERR_POLICY_UNKNOWN'],
      ['末尾多一个空格', [Buffer.from('travel/expense-policy@v2 ')], 'ERR_POLICY_UNKNOWN'],
      ['库名首字母大写', [Buffer.from('Travel/expense-policy@v2')], 'ERR_POLICY_UNKNOWN'],
    ];
    for (const [label, args, code] of expected) {
      let actual;
      try {
        actual = lookupLimit(...args);
      } catch (error) {
        actual = error.code ?? error.message;
      }
      if (actual !== code) throw new Error(`${label}应报告 ${code}，却得到 ${actual}`);
    }
    const actual = lookupLimit(travel);
    if (actual !== 650) throw new Error(`出错后查询 v2，得到 ${actual}`);
    console.log('参数、编码、长度、未知制度错误均已验证，后续调用正常');
  }
} catch (error) {
  console.error(`调用失败：${error.code ? error.code + ' ' : ''}${error.message.split('\n')[0]}`);
  process.exitCode = 1;
}
