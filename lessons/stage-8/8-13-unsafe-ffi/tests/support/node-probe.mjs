// 用法：node --expose-gc node-probe.mjs <练习的动态库> <计数模块> <场景>
import { setImmediate as nextTurn } from 'node:timers/promises';

const [addonPath, meterPath, mode] = process.argv.slice(2);
// 直接加载 Cargo 的产物，不用先改名成 .node。
function loadNative(path) {
  const module = { exports: {} };
  process.dlopen(module, path);
  return module.exports;
}

class Mismatch extends Error {}

function expect(ok, what, expected, actual) {
  if (!ok) throw new Mismatch(`${what}\n期望：${expected}\n实际：${actual}`);
}

/** 把返回值连同类型写出来，数字 650 和字符串 "650" 要分得开。 */
function describe(value) {
  if (typeof value === 'number') return `返回数字 ${value}`;
  if (typeof value === 'string') return `返回字符串 ${JSON.stringify(value)}`;
  if (value === undefined || value === null) return `返回 ${value}`;
  return `返回 ${typeof value} 类型的值`;
}

/** 调用一次，返回「值」或「抛出的错误码」，都写成读得懂的文字。 */
function attempt(run) {
  try {
    return describe(run());
  } catch (error) {
    return error.code ? `抛出 ${error.code}` : `抛出没有 code 的异常：${error.message}`;
  }
}

function same(what, run, expected) {
  const actual = attempt(run);
  expect(actual === expected, what, expected, actual);
}

const native = loadNative(addonPath);
const need = (name) => {
  expect(
    typeof native[name] === 'function',
    `原生模块没有导出 ${name}`,
    `注册函数把 ${name} 挂到 exports 上`,
    `导出的有：${Object.keys(native).join('、') || '什么都没有'}`,
  );
  return native[name];
};
const key = (text) => Buffer.from(text);
const travel = key('travel/expense-policy@v2');

function values() {
  const lookupLimit = need('lookupLimit');
  for (const [text, limit] of [
    ['travel/expense-policy@v1', 500],
    ['travel/expense-policy@v2', 650],
    ['finance/expense-policy@v2', 900],
  ]) {
    same(`在 Node 里查询 ${text}`, () => lookupLimit(key(text)), `返回数字 ${limit}`);
  }
  const packet = key('!travel/expense-policy@v2?');
  const view = new Uint8Array(packet.buffer, packet.byteOffset + 1, packet.length - 2);
  same('视图只覆盖缓冲区中间一段时，查询读错了范围', () => lookupLimit(view), '返回数字 650');
}

function errors() {
  const lookupLimit = need('lookupLimit');
  const shared = new Uint8Array(new SharedArrayBuffer(travel.length));
  shared.set(travel);
  const detached = Uint8Array.from(travel);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  for (const [label, args, code] of [
    ['不传参数', [], 'ERR_POLICY_ARGUMENT'],
    ['多传一个参数', [travel, travel], 'ERR_POLICY_ARGUMENT'],
    ['传字符串', [travel.toString()], 'ERR_POLICY_ARGUMENT'],
    ['传 Uint16Array', [new Uint16Array([1, 2])], 'ERR_POLICY_ARGUMENT'],
    ['传共享内存的视图', [shared], 'ERR_POLICY_ARGUMENT'],
    ['传已经转移走的视图', [detached], 'ERR_POLICY_UNKNOWN'],
    ['传空的 Buffer', [Buffer.alloc(0)], 'ERR_POLICY_UNKNOWN'],
    ['传坏 UTF-8', [Buffer.from([0xff])], 'ERR_POLICY_UTF8'],
    ['传刚好 64 字节', [Buffer.alloc(64, 0x61)], 'ERR_POLICY_UNKNOWN'],
    ['传 66 字节的中文', [key('差'.repeat(22))], 'ERR_POLICY_TOO_LONG'],
    ['传超长又含坏字节的内容', [Buffer.alloc(65, 0xff)], 'ERR_POLICY_TOO_LONG'],
    ['传没有的版本', [key('travel/expense-policy@v3')], 'ERR_POLICY_UNKNOWN'],
    ['末尾多一个空格', [key('travel/expense-policy@v2 ')], 'ERR_POLICY_UNKNOWN'],
  ]) {
    same(`给 lookupLimit ${label}`, () => lookupLimit(...args), `抛出 ${code}`);
  }
  same('出过错以后再查一次差旅 v2', () => lookupLimit(travel), '返回数字 650');
}

function panics() {
  const lookupLimit = need('lookupLimit');
  same(
    '查询那条会 panic 的坏记录 travel/expense-policy@v0',
    () => lookupLimit(key('travel/expense-policy@v0')),
    '抛出 ERR_POLICY_NATIVE',
  );
  same('panic 之后再查一次差旅 v2', () => lookupLimit(travel), '返回数字 650');
}

async function collect(until) {
  for (let round = 0; round < 60; round++) {
    globalThis.gc();
    await nextTurn();
    if (until()) return true;
  }
  return false;
}

const meter = loadNative(meterPath);
const live = () => meter.liveBlocks(addonPath);

/** 核对一次用到句柄的调用。对不上时，句柄指向的内存已经释放的话一并说明。 */
function sameWith(policy, what, run, expected) {
  const actual = attempt(run);
  const freed = meter.isFreed(addonPath, policy) === 1;
  const hint = freed ? '。这个句柄指向的内存在读之前就已经释放了，指针是悬垂的' : '';
  expect(actual === expected, what, expected, `${actual}${hint}`);
}

/** 不是本模块交出的值，哪个函数收到都要拒绝。 */
function rejectsForeign(name, use) {
  for (const [label, value] of [
    ['普通对象', {}],
    ['一个 Buffer', travel],
    [' undefined', undefined],
    ['另一个原生模块创建的 external', meter.foreignHandle()],
  ]) {
    same(`给 ${name} 传${label}`, () => use(value), '抛出 ERR_POLICY_ARGUMENT');
  }
}

async function handles() {
  const openPolicy = need('openPolicy');
  const policyLabel = need('policyLabel');
  const closePolicy = need('closePolicy');

  const kept = openPolicy(travel);
  const finance = openPolicy(key('finance/expense-policy@v2'));
  const label = (policy) => () => policyLabel(policy);
  sameWith(kept, '读差旅 v2 句柄的文字', label(kept), '返回字符串 "每晚 650 元"');
  sameWith(finance, '读财务句柄的文字', label(finance), '返回字符串 "每晚 900 元"');
  sameWith(kept, '同一个句柄再读一次', label(kept), '返回字符串 "每晚 650 元"');
  same(
    '打开没有的制度',
    () => openPolicy(key('travel/expense-policy@v3')),
    '抛出 ERR_POLICY_UNKNOWN',
  );
  same(
    '打开那条会 panic 的坏记录 travel/expense-policy@v0',
    () => openPolicy(key('travel/expense-policy@v0')),
    '抛出 ERR_POLICY_NATIVE',
  );
  rejectsForeign('policyLabel', policyLabel);
  rejectsForeign('closePolicy', closePolicy);
  sameWith(finance, '关闭财务句柄', () => closePolicy(finance), '返回 undefined');
  sameWith(finance, '关闭后再读', label(finance), '抛出 ERR_POLICY_CLOSED');
  sameWith(finance, '关闭第二次', () => closePolicy(finance), '返回 undefined');
  sameWith(kept, '关掉一个句柄后读另一个', label(kept), '返回字符串 "每晚 650 元"');

  const openMany = () => {
    for (let index = 0; index < 60; index++) {
      const policy = openPolicy(travel);
      policyLabel(policy);
      if (index % 3 === 0) closePolicy(policy);
    }
  };
  // 先跑一轮，标准库第一次用到的内部内存不算在内。
  openMany();
  await collect(() => false);
  const before = live();
  // 关闭要立刻放掉文字，不能等垃圾回收。
  const empty = live();
  const early = Array.from({ length: 20 }, () => openPolicy(travel));
  for (const policy of early) policyLabel(policy);
  const opened = live();
  // 每个句柄只有一块内存时，文字是读的时候现拼的，关闭时没有文字要放。
  const keepsText = opened - empty > early.length * 1.5;
  for (const policy of early) closePolicy(policy);
  const closed = live();
  expect(
    !keepsText || closed <= opened - early.length,
    '关闭了 20 个句柄，它们的文字没有当场释放',
    'closePolicy 当场释放文字，不等垃圾回收',
    `关闭前 ${opened} 块，关闭后 ${closed} 块`,
  );
  early.length = 0;
  openMany();
  openMany();
  // V8 可能还留着最近一两个句柄，留出余量。漏掉释放的写法至少多出几十块。
  const settled = await collect(() => live() <= before + 10);
  expect(
    settled,
    '句柄都不用了，垃圾回收之后 Rust 的内存还在',
    `回到 ${before} 块左右，每个句柄由终结器释放`,
    `还剩 ${live()} 块，这期间又打开过 140 个句柄`,
  );
  sameWith(kept, '多次垃圾回收之后，读一直拿着的句柄', label(kept), '返回字符串 "每晚 650 元"');
}

function limits() {
  const openPolicy = need('openPolicy');
  const closePolicy = need('closePolicy');
  const policyLimit = need('policyLimit');
  const kept = openPolicy(travel);
  const finance = openPolicy(key('finance/expense-policy@v2'));
  const limit = (policy) => () => policyLimit(policy);
  sameWith(kept, '读差旅 v2 句柄的上限', limit(kept), '返回数字 650');
  sameWith(finance, '读财务句柄的上限', limit(finance), '返回数字 900');
  rejectsForeign('policyLimit', policyLimit);
  closePolicy(finance);
  sameWith(finance, '关闭后再读上限', limit(finance), '抛出 ERR_POLICY_CLOSED');
  sameWith(kept, '关掉一个句柄后读另一个的上限', limit(kept), '返回数字 650');
}

try {
  await { values, errors, panics, handles, limits }[mode]();
  console.log('mll-ok');
} catch (error) {
  console.log(
    error instanceof Mismatch
      ? error.message
      : `调用原生模块时出错\n期望：正常返回\n实际：${error.message}`,
  );
}
