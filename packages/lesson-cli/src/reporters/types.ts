/**
 * 统一的判题结果结构：不管是 Vitest、pytest、cargo、go 还是 JUnit，
 * 都由各自的适配器转成这个结构，再由同一套代码输出给学习者。
 */
export interface CaseResult {
  /** 用例名，即中文的要求描述 */
  name: string;
  passed: boolean;
  /**
   * 没有结论的用例：判题要求每条都实际跑过，所以不能算满足，但也说不出代码对不对。
   * 有 message 时写明为什么没有跑到，没有时注明「被跳过」
   */
  skipped?: boolean;
  /**
   * 专门讲某项检查的要求，而这台电脑做不了那项检查（见 Unchecked）：其余部分都通过了，但不能说满足。
   * passed 仍是 true：学习者没有可改的，不影响退出码
   */
  unchecked?: true;
  /**
   * 这条在这个系统上没法检查，值是原因，如「Windows 没有 SIGTERM」。
   * passed 仍是 true：不计入要检查的条数，也不影响满分，显示时单独列出
   */
  unsupported?: string;
  /** 不是一条要求，而是整个测试文件没能运行（加载失败、被测服务没就绪）；不计入要求数 */
  loadFailed?: boolean;
  /** 没通过的说明（已去掉期望值、实际值和堆栈） */
  message?: string;
  expected?: string;
  actual?: string;
  /** 堆栈或完整的错误输出，只在 --verbose 时显示 */
  stack?: string;
}

/** 课程声明了要做、这台电脑却做不了的检查，如没有 C 编译器时的竞态检测 */
export interface Unchecked {
  /** 检查的名字，如「竞态检测」 */
  what: string;
  /** 为什么做不了、怎样启用 */
  reason: string;
}

export interface ReporterAdapter {
  /** 读取判题命令写出的报告；报告不存在或无法解析时抛错 */
  read(reportPath: string): CaseResult[];
  /** 判题结论之后要显示的提醒 */
  notes?(reportPath: string): string[];
  unchecked?(reportPath: string): Unchecked | undefined;
}

/** 判题没跑成，原因在环境而不在学习者的代码；message 是给学习者看的完整说明。 */
export class JudgeEnvironmentError extends Error {}
