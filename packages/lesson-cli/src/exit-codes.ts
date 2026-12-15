/**
 * 退出码：脚本和 CI 靠它区分「判题没通过」和「根本没跑起来」。
 * check:lessons 要求起始代码的判题结果是 failed，而不是 environment 或 timeout。
 */
export const ExitCode = {
  /** 成功；判题时表示全部要求都满足 */
  ok: 0,
  /**
   * 学习者代码的问题：判题有要求没满足，包括代码一启动就报错（如服务起不来、语法错误），
   * 这时判题报告里会写明，并附上代码自己的输出；示例异常退出也是 1
   */
  failed: 1,
  /** 命令、编号或选项写错，或者还没有 start */
  usage: 2,
  /** 环境问题：缺工具链或版本不够、依赖没装、端口被占用、目录没有权限、模拟模型没起来、判题命令本身没跑起来 */
  environment: 3,
  /** 判题超过总时长、也没有写出完整报告（如死循环），已结束整棵进程树 */
  timeout: 4,
  /** 被 Ctrl+C 或终止信号打断 */
  interrupted: 130,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/** 命令里可预期的错误：只打印给学习者看的说明，不打印堆栈。 */
export class CliError extends Error {
  readonly exitCode: ExitCodeValue;

  constructor(message: string, exitCode: ExitCodeValue) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}
