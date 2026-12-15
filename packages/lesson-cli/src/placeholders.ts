export interface PlaceholderValues {
  /** 课程目录 */
  lesson: string;
  /** 被测代码目录：workspace/<编号>、参考答案或起始代码 */
  target: string;
  /** 判题测试目录 */
  tests: string;
  /** 判题报告文件，只有判题命令有 */
  report?: string;
  /** 示例端口，只有示例命令有 */
  port?: number;
}

/**
 * 替换命令里的占位符。命令是参数数组、不经过 shell，
 * 所以替换进去的路径带空格或中文也不需要加引号。
 * 占位符可以嵌在参数中间，如 `--outputFile={report}`。
 */
export function fillPlaceholders(args: readonly string[], values: PlaceholderValues): string[] {
  return args.map((arg) =>
    arg.replace(
      /\{(lesson|target|tests|report|port)\}/g,
      (whole, name: keyof PlaceholderValues) => {
        const value = values[name];
        if (value === undefined) {
          // lesson.json 校验时已经限制了各命令能用的占位符，走到这里说明调用方漏传了值
          throw new Error(`占位符 ${whole} 没有对应的值`);
        }
        return String(value);
      },
    ),
  );
}
