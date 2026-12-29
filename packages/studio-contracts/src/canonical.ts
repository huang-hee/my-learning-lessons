// 规范化和哈希只有这一份实现，别的语言拿到的哈希当作不透明的键用。

/**
 * 规范化：对象的键按 UTF-16 码元升序，不留空白，字符串用 JSON 的最短转义。返回值按 UTF-8 编码就是规范化字节。
 * 只收资产正文里能有的内容：小数、-0、超范围的整数、落单的代理项都抛 TypeError。
 */
export function canonicalize(value: unknown): string {
  return write(value, '');
}

/** "sha256:" 加规范化字节的 SHA-256。定义要先去掉 layout，计划要先去掉 hash */
export function hashOf(value: unknown): string {
  return `sha256:${sha256(new TextEncoder().encode(canonicalize(value)))}`;
}

function write(value: unknown, pointer: string): string {
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
      throw new TypeError(`${pointer || '/'}：${value} 不是范围内的整数，不能规范化`);
    }
    return String(value);
  }
  if (typeof value === 'string') return writeString(value, pointer);
  if (Array.isArray(value)) {
    // 不用 map：它会跳过空位，写出不合法的 JSON
    const items = Array.from(value, (item, index) => write(item, `${pointer}/${index}`));
    return `[${items.join(',')}]`;
  }
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const members = Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => `${writeString(key, pointer)}:${write(object[key], `${pointer}/${key}`)}`);
    return `{${members.join(',')}}`;
  }
  throw new TypeError(`${pointer || '/'}：${typeof value} 不是 JSON 的值`);
}

function writeString(value: string, pointer: string): string {
  if (!value.isWellFormed()) {
    throw new TypeError(`${pointer || '/'}：字符串里有落单的代理项，不能规范化`);
  }
  return JSON.stringify(value);
}

// region SHA-256

// 浏览器的 crypto.subtle.digest 是异步的，node:crypto 在浏览器里没有；同步的 hashOf() 只能自己算

/** 前 count 个质数的平方根或立方根，取小数部分的前 32 位 */
function rootFractions(count: number, root: (prime: number) => number): Uint32Array {
  const fractions = new Uint32Array(count);
  let found = 0;
  for (let candidate = 2; found < count; candidate++) {
    let prime = true;
    for (let divisor = 2; divisor * divisor <= candidate; divisor++) {
      if (candidate % divisor === 0) prime = false;
    }
    if (prime) fractions[found++] = (root(candidate) % 1) * 2 ** 32;
  }
  return fractions;
}

const INITIAL = rootFractions(8, Math.sqrt);
const ROUND = rootFractions(64, Math.cbrt);

function sha256(message: Uint8Array): string {
  const padded = new Uint8Array(Math.ceil((message.length + 9) / 64) * 64);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((message.length * 8) / 2 ** 32));
  view.setUint32(padded.length - 4, message.length * 8);

  const state = INITIAL.slice();
  const words = new Uint32Array(64);
  const word = (index: number) => words[index] as number;
  const rotate = (x: number, bits: number) => (x >>> bits) | (x << (32 - bits));
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = word(i - 15);
      const y = word(i - 2);
      const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
      const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
      words[i] = word(i - 16) + s0 + word(i - 7) + s1;
    }
    let [a, b, c, d, e, f, g, h] = state as unknown as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i++) {
      const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + (ROUND[i] as number) + word(i)) | 0;
      const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => {
      state[i] = (state[i] as number) + value;
    });
  }
  return Array.from(state, (value) => value.toString(16).padStart(8, '0')).join('');
}

// endregion SHA-256
