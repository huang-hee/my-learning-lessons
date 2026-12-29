/** verified：核对过；unverified：还没核对，或者现在没法核对 */
export type Status = 'verified' | 'unverified';

/** 一次取舍。evidence 里是依据，写法见 evidence.ts */
export interface Decision {
  question: string;
  /** 当时真的能选的方案，至少两个 */
  options: string[];
  /** 选中的，和 options 里的一项完全相同 */
  choice: string;
  reason: string;
  /** 这样选要承担什么 */
  cost: string;
  /** 看到什么情况就重新选 */
  revisit: string;
  evidence: string[];
}

export interface Claim {
  claim: string;
  status: Status;
  evidence: string[];
  /** unverified 时必填：靠哪一条下一步去核对，写它的 id */
  next?: string;
}

export interface Risk {
  risk: string;
  /** 靠哪一条下一步去处理，写它的 id */
  next: string;
}

export interface NextStep {
  id: string;
  action: string;
  owner: string;
  /** 用什么数据、什么环境、多少次 */
  sample: string;
  /** 看到什么算完成 */
  doneWhen: string;
  /** 补哪一项能力，写 roles.ts 里的 id */
  closes?: string;
}

/** 一件拿得出来的东西，shows 是它能说明的能力 */
export interface Product {
  name: string;
  /** 仓库里的文件，或者 https 链接 */
  ref: string;
  shows: string[];
}

export interface ReviewPlan {
  title: string;
  /** 复盘的是什么，没有包括什么 */
  scope: string;
  decisions: Decision[];
  claims: Claim[];
  risks: Risk[];
  /** roles.ts 里的岗位 id */
  role: string;
  products: Product[];
  nextSteps: NextStep[];
}

/** 计划里的一处问题，path 如 claims[1].evidence */
export interface Problem {
  path: string;
  message: string;
}

/** 有哪些东西可以指：课程总表、仓库里的文件、岗位和能力清单 */
export interface Catalog {
  hasLesson(id: string): boolean;
  hasFile(path: string): boolean;
  hasRole(id: string): boolean;
  hasAbility(id: string): boolean;
}

export interface Ability {
  id: string;
  title: string;
  /** 在哪几节课里做过 */
  lessons: string[];
  /** 岗位要求里必须有的 */
  must: boolean;
}

export interface Role {
  id: string;
  title: string;
  abilities: Ability[];
}

/** 自查表的一行 */
export interface Row {
  ability: Ability;
  /** 能打开的产物的名字 */
  products: string[];
  /** 没有产物就是缺口 */
  gap: boolean;
  /** 哪一条下一步会补上它，没有安排时是 null */
  stepId: string | null;
}
