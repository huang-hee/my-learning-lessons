import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  JudgeEnvironmentError,
  type CaseResult,
  type ReporterAdapter,
  type Unchecked,
} from './types.ts';

/**
 * Go、Java 判题适配器（go.ts、java.ts）写出的报告：结果已经整理成统一结构，这里只校验和读取。
 * 环境有问题（下载失败、工具版本不够、判题代码自己写错）时只有 environment，不算学习者的代码没通过。
 */
export interface JudgeReport {
  results: CaseResult[];
  /** 判题结论之后显示的提醒，如「锁被复制了」 */
  notes?: string[];
  unchecked?: Unchecked;
  environment?: string;
  /** 没有写 @DisplayName 的 Java 用例。reporter 是 java 时不允许，旧课用 junit 时照旧显示方法名 */
  unnamed?: string[];
}

const Report = z.strictObject({
  results: z.array(
    z.strictObject({
      name: z.string(),
      passed: z.boolean(),
      skipped: z.boolean().optional(),
      unchecked: z.literal(true).optional(),
      unsupported: z.string().optional(),
      loadFailed: z.boolean().optional(),
      message: z.string().optional(),
      expected: z.string().optional(),
      actual: z.string().optional(),
      stack: z.string().optional(),
    }),
  ),
  notes: z.array(z.string()).optional(),
  unchecked: z.strictObject({ what: z.string(), reason: z.string() }).optional(),
  environment: z.string().optional(),
  unnamed: z.array(z.string()).optional(),
});

export function parseJudgeReport(json: string): JudgeReport {
  const report: JudgeReport = Report.parse(JSON.parse(json));
  if (report.environment !== undefined) throw new JudgeEnvironmentError(report.environment);
  return report;
}

export const reportAdapter: ReporterAdapter = {
  read(reportPath) {
    const { results, unnamed } = parseJudgeReport(readFileSync(reportPath, 'utf8'));
    if (unnamed !== undefined) {
      throw new JudgeEnvironmentError(
        `判题用例要用 @DisplayName 写出要求，这些没有写：${unnamed.join('、')}`,
      );
    }
    return results;
  },
  unchecked: (reportPath) => parseJudgeReport(readFileSync(reportPath, 'utf8')).unchecked,
  notes: (reportPath) => parseJudgeReport(readFileSync(reportPath, 'utf8')).notes ?? [],
};
