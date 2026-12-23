import type { Curriculum } from '@mll/curriculum';

export interface CheckIssue {
  /** 出错位置：文件路径或数据路径，便于定位。 */
  location: string;
  message: string;
}

export interface CheckContext {
  repoRoot: string;
  /** 已通过结构校验的课程总表，其余检查都以它为准。 */
  curriculum: Curriculum;
}

/** 还没有可检查的内容（如站点、课文、图片还不存在）时返回，说明原因而不是报错。 */
export interface NothingToCheck {
  nothingToCheck: string;
}

/** 除了问题还有警告：警告打印出来，不影响退出码（如豁免清单里还没达标的课） */
export interface IssuesAndWarnings {
  issues: CheckIssue[];
  warnings: CheckIssue[];
}

export type CheckOutcome = CheckIssue[] | IssuesAndWarnings | NothingToCheck;

export interface ContentCheck {
  name: string;
  run(context: CheckContext): CheckOutcome | Promise<CheckOutcome>;
}

export interface CheckResult {
  name: string;
  issues: CheckIssue[];
  /** 不影响退出码的提醒 */
  warnings?: CheckIssue[];
  /** 前置检查失败而没有执行。 */
  skipped?: boolean;
  /** 没有可检查的内容时的说明。 */
  nothingToCheck?: string;
}
