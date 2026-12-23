/**
 * 用例在这个系统上没法检查（如 Windows 没有 SIGTERM）时，跳过的原因以这几个字开头。
 * 各语言的写法见 docs/05-课程编写规范.md。没写原因的跳过仍算「没有结论」，不能悄悄少判几条。
 */
export const UNSUPPORTED = '这个系统上不检查';

/** 跳过的原因是「这个系统上不检查：…」时返回后面的部分 */
export function splitUnsupported(reason: string | undefined): string | undefined {
  const found = /这个系统上不检查[：:]\s*([^\n]+)/.exec(reason ?? '')?.[1];
  return found?.trim();
}
