/**
 * 统一的判题结果结构：不管是 Vitest、pytest 还是以后的 cargo、go test，
 * 都由各自的适配器转成这个结构，再由同一套代码输出给学习者。
 */
export interface CaseResult {
  /** 用例名，即中文的要求描述 */
  name: string;
  passed: boolean;
  /** 被跳过的用例：判题要求每条都实际跑过，所以按「没满足」处理，输出里注明「被跳过」 */
  skipped?: boolean;
  /** 不是一条要求，而是整个测试文件没能运行（加载失败、被测服务没就绪）；不计入要求数 */
  loadFailed?: boolean;
  /** 没通过的说明（已去掉期望值、实际值和堆栈） */
  message?: string;
  expected?: string;
  actual?: string;
  /** 堆栈或完整的错误输出，只在 --verbose 时显示 */
  stack?: string;
}

export interface ReporterAdapter {
  /** 读取判题命令写出的报告；报告不存在或无法解析时抛错 */
  read(reportPath: string): CaseResult[];
}
