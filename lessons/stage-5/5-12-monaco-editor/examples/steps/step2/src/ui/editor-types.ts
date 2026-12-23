/** 模板里可以引用的一个上游产物 */
export interface Variable {
  name: string;
  detail: string;
  sample: string;
}

/** 一处问题。JSON 用字段路径（JSON Pointer）指位置，模板用字符起止位置 */
export interface Problem {
  message: string;
  pointer?: string;
  start?: number;
  end?: number;
  fix?: { title: string; text: string };
}

/** 已经落到某一行上的问题 */
export interface PlacedProblem {
  line: number;
  message: string;
  from: 'local' | 'server';
}

/** 检查做到哪一步：还没检查；有问题，还没找到在哪一行；检查完了。页面要分开写 */
export type CheckState = 'unchecked' | 'locating' | 'done';

export interface CheckResult {
  state: CheckState;
  problems: PlacedProblem[];
}

/** 编辑器外壳认识的文件。哪些内容合法由业务模块的 check 决定 */
export interface EditorFile {
  name: string;
  language: 'json' | 'prompt-template';
  schema?: object;
  variables?: readonly Variable[];
  check: (text: string) => Problem[];
}
