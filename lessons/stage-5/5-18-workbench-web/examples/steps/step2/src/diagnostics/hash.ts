// 把一段文字变成 0 到 2³² 之间的整数，结果均匀分布。只用来分组，不能用来加密。练习里不用改。
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  }
  // 再搅拌一次，让只差一个字符的文字结果也差很远
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}
