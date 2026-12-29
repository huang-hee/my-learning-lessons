/** 一条要求没满足时的说明，三段：发生了什么、期望什么、实际是什么 */
export class PortfolioError extends Error {
  constructor(what: string, expected: string, actual: string) {
    super(`${what}\n期望：${expected}\n实际：${actual}`);
    // 判题命令按这个名字认出「要求没满足」，别的名字会当成代码运行出错
    this.name = 'AssertionError';
  }
}

export function fail(what: string, expected: string, actual: string): never {
  throw new PortfolioError(what, expected, actual);
}

const PLACEHOLDER = /^(无|没有|暂无|略|同上|待补|待定|todo|tbd|none|n\/a|\.+|…+)[。.！!]*$/i;

/** 写了实际内容：不是「无」「待补」，也不短到什么都没说 */
export function isMeaningful(text: string, minimum = 8): boolean {
  const trimmed = text.trim();
  return trimmed.length >= minimum && !PLACEHOLDER.test(trimmed);
}
