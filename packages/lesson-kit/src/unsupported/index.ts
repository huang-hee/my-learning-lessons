/** 判题命令按这几个字认出这种跳过，和 packages/lesson-cli/src/reporters/unsupported.ts 里的一致 */
const UNSUPPORTED = '这个系统上不检查';

interface Context {
  annotate: (message: string, type: string) => Promise<unknown>;
  skip: () => never;
}

type Test = (name: string, run: never, timeout?: number) => void;

/**
 * 有的要求在某个系统上没法检查，如 Windows 没有 SIGTERM。when 成立时返回的 it 跳过用例，并写明原因：
 * 判题结果里单独列为「这个系统上不检查」，不算没满足。只写 it.skip 时说不出原因，算没有结论。
 *
 *   const itWithSignals = unsupportedWhen(it, process.platform === 'win32', 'Windows 没有 SIGTERM');
 */
export function unsupportedWhen<T extends Test>(it: T, when: boolean, reason: string): T {
  if (!when) return it;
  const skip = async (context: Context) => {
    await context.annotate(reason, UNSUPPORTED);
    context.skip();
  };
  const skipped: Test = (name, _run, timeout) => it(name, skip as never, timeout);
  return skipped as T;
}
