import type { GoSource } from './go-compile.ts';

/** 从 Go 的调用栈里找练习代码的位置。判题以 -trimpath 编译，文件写成「模块路径/相对路径」。 */

export interface Frame {
  /** 完整的函数名，如 lesson/notes.(*AuditStore).Put */
  call: string;
  file: string;
  line: string;
}

/** panic 的调用栈顶格写函数名，竞态报告缩进两格；下一行是文件和行号 */
export function parseFrames(text: string): Frame[] {
  return [...text.matchAll(/^ *(\S+)\(.*\)\n\s+(.+):(\d+)(?: .*)?$/gm)].map(
    ([, call, file, line]) => ({ call: call!, file: file!, line: line! }),
  );
}

/** 去掉包路径，如 (*AuditStore).Put */
export function shortCall(call: string): string {
  return call.slice(call.lastIndexOf('/') + 1).replace(/^[^.]*\./, '');
}

export const isGradeFrame = (frame: Frame): boolean => frame.file.endsWith('_test.go');

/** 练习模块里的调用，判题测试除外 */
export function isLearnerFrame(frame: Frame, source: GoSource): boolean {
  const { call } = frame;
  return (
    (call.startsWith(`${source.module}.`) || call.startsWith(`${source.module}/`)) &&
    !isGradeFrame(frame)
  );
}

/** 学习者能打开的位置；不是练习里的文件时返回 undefined */
export function place(
  { file, line }: Pick<Frame, 'file' | 'line'>,
  source: GoSource,
): string | undefined {
  if (!file.startsWith(`${source.module}/`) || file.endsWith('_test.go')) return undefined;
  return `${source.display}${file.slice(source.module.length + 1)} 第 ${line} 行`;
}

/** 调用栈里最靠里的练习代码 */
export function locate(text: string, source: GoSource): string | undefined {
  for (const match of text.matchAll(/^\s+(\S.*\.go):(\d+)(?: .*)?$/gm)) {
    const found = place({ file: match[1]!, line: match[2]! }, source);
    if (found !== undefined) return found;
  }
  return undefined;
}
