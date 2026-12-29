/**
 * 把字符串编成 GB18030 字节，只给模拟的老系统用。
 *
 * Node 只带解码器（TextDecoder），没有编码器。这里把全部双字节组合解码一遍，反过来建一张
 * 「字符 → 字节」的表，覆盖日常汉字和全角符号；四字节的生僻字用不到，遇到就报错。
 */
const table = new Map<string, readonly [number, number]>();

function fillTable(): void {
  const decoder = new TextDecoder('gb18030');
  for (let high = 0x81; high <= 0xfe; high += 1) {
    for (let low = 0x40; low <= 0xfe; low += 1) {
      if (low === 0x7f) continue;
      const char = decoder.decode(Uint8Array.of(high, low));
      if ([...char].length === 1 && char !== '\ufffd') table.set(char, [high, low]);
    }
  }
}

export function encodeGb18030(text: string): Uint8Array {
  if (table.size === 0) fillTable();
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
      continue;
    }
    const pair = table.get(char);
    if (!pair) throw new Error(`编码表里没有这个字：${char}`);
    bytes.push(...pair);
  }
  return Uint8Array.from(bytes);
}
