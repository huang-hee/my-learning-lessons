/**
 * 设计文档的格式。文字怎么写随你，名字、顺序、公式和上限要能对得上。
 * 这个文件不用改，填 design.ts。
 */

export interface Component {
  id: string;
  /**
   * 谁在做决定：
   * person 是人，page 是浏览器，program 是你写的服务端程序，
   * model 是大模型（输出只能当资料），store 是只管存取的数据库或索引。
   */
  kind: 'person' | 'page' | 'program' | 'model' | 'store';
  /** 一句话说它负责什么、不做什么 */
  duty: string;
}

/** 一条数据流：from 把 carries 说的东西送到 to */
export interface Flow {
  from: string;
  to: string;
  carries: string;
}

/** 题目给的规模。面试官会换掉其中的数字 */
export interface Scale {
  employees: number;
  questionsPerDay: number;
  workHours: number;
  /** 高峰时的请求量是上班时间平均值的几倍 */
  peakFactor: number;
  /** 一个问题平均要处理几秒 */
  secondsPerQuestion: number;
  inputTokens: number;
  outputTokens: number;
  documents: number;
  chunksPerDocument: number;
  dimensions: number;
  bytesPerDimension: number;
  /** 每个 token 多少微元，1 元 = 1,000,000 微元 */
  inputPrice: number;
  outputPrice: number;
  /** 转给制度专员的问题占几成 */
  handOffShare: number;
}

export interface Estimates {
  /** 高峰时每秒几个问题 */
  peakPerSecond: (scale: Scale) => number;
  /** 高峰时同时有几个问题在处理 */
  inFlight: (scale: Scale) => number;
  /** 高峰时每分钟用掉多少 token，输入输出合计 */
  tokensPerMinute: (scale: Scale) => number;
  /** 向量索引里光是向量占多少字节 */
  indexBytes: (scale: Scale) => number;
  /** 一天的模型费用，单位元 */
  costPerDay: (scale: Scale) => number;
  /** 一天转给制度专员多少条待办 */
  todosPerDay: (scale: Scale) => number;
}

/** 回答一个问题要做的动作 */
export type Action =
  /** 从登录状态得到这个人是谁、现在能读哪些知识库 */
  | 'identify'
  /** 等到轮到他，占一个名额。先要知道他是哪个部门的 */
  | 'wait-for-slot'
  /** 按问题里的业务日期定下用制度的哪一版 */
  | 'pick-version'
  /** 在已经定下的范围里找候选段落，取最相关的三段 */
  | 'retrieve'
  /** 从候选里去掉他读不到的 */
  | 'filter-readable'
  /** 模型照候选段落写一句回答，并标出引用的是哪段 */
  | 'generate'
  /** 按知识库、文档、版本回读原文，按这一刻的权限重新检查 */
  | 'read-source'
  /** 核对手上的原文支不支持这句回答，几段原文有没有互相矛盾 */
  | 'check-support'
  /** 把回答和出处给提问的人 */
  | 'show-answer';

export interface PipelineStep {
  do: Action;
  /** 由哪个组件做，写组件的 id */
  by: string;
  /** 最多等多少毫秒，到点就不再等，改走 whenStuck */
  limitMs: number;
}

/** 答不了的时候怎么办 */
export type Fallback =
  /** 建一条待办交给制度专员，告诉用户已转人工 */
  | 'hand-off'
  /** 告诉用户还没查完，转到后台接着做，好了通知他 */
  | 'finish-later'
  /** 告诉用户没有找到依据 */
  | 'say-not-found'
  /** 照样把草稿给用户 */
  | 'show-anyway';

/** 转人工时，待办里带什么 */
export type TodoField =
  /** 为什么答不了 */
  | 'reason'
  /** 已经核对过的内容和它的出处 */
  | 'checked'
  /** 模型写的、没有通过核对的草稿 */
  | 'draft'
  /** 提问的人读不到的文档标题 */
  | 'hidden-titles';

export type JobStep =
  /** 把问题存进数据库，从此有编号、查得到 */
  | 'record-question'
  /** 按最坏情况预留这次的模型费用 */
  | 'reserve-budget'
  /** 走一遍 pipeline，结果先在内存里 */
  | 'run-pipeline'
  /** 把结果存进数据库 */
  | 'save-result'
  /** 需要人工时建一条待办 */
  | 'create-todo'
  /** 按实际用量结算，多预留的退回去 */
  | 'settle-budget'
  /** 写下最后一个事件，用户看到结局。写过之后这个问题就算办完，重启也不再管它 */
  | 'finish';

/** 重复的动作靠什么认出来 */
export type DedupeKey =
  /** 问题的编号，重启前后不变 */
  | 'question-id'
  /** 这一次执行的编号，每次重跑都换一个 */
  | 'attempt-id'
  /** 不带键 */
  | 'none';

/** 每个问题都要留下的记录 */
export type RecordField =
  | 'questionId'
  | 'department'
  | 'documentVersion'
  | 'stepMs'
  | 'tokens'
  | 'outcome'
  | 'attempt'
  /** 引用的制度原文 */
  | 'sourceText';

export type FailureName =
  'model-slow' | 'model-refuses-more' | 'index-behind' | 'permission-revoked' | 'process-restarted';

export interface Design {
  components: Component[];
  flows: Flow[];
  estimates: Estimates;
  pipeline: PipelineStep[];
  whenStuck: {
    /** 没有资料，或者原文不支持这句回答 */
    noEvidence: Fallback;
    /** 几段有效的原文互相矛盾 */
    conflict: Fallback;
    /** 某一步到了时间上限 */
    timeout: Fallback;
    /** 转人工的待办里带什么 */
    todoCarries: TodoField[];
    /** 存下去向（待办或后台）并回复用户，要预留多少毫秒 */
    reserveMs: number;
  };
  job: {
    steps: JobStep[];
    budgetKey: DedupeKey;
    todoKey: DedupeKey;
    /** 进程重启后，没办完的问题怎么办 */
    afterRestart: 'run-again' | 'mark-failed' | 'leave-it';
  };
  limits: {
    /** 全公司同时处理几个问题 */
    running: number;
    /** 一个部门最多占几个 */
    runningPerDepartment: number;
    /**
     * 有名额空出来，下一个给谁。
     * first-come：排在最前面的；
     * fewest-running：正在处理的最少的部门，一样多就给排在最前面的；
     * fewest-then-least-recent：正在处理的最少的部门，一样多就给最久没派到的
     */
    pick: 'first-come' | 'fewest-running' | 'fewest-then-least-recent';
    /** 一个部门最多排几个，转到后台的也算 */
    queuePerDepartment: number;
    /** 队也满了 */
    whenFull: 'say-when-to-retry' | 'drop-silently' | 'queue-anyway';
  };
  /** 每个问题都记下哪些 */
  records: RecordField[];
  /** 告警：名字 → 从哪几项记录算出来、到多少就叫人 */
  alerts: Record<string, { from: RecordField[]; when: string }>;
  failures: Record<
    FailureName,
    {
      /** 哪个组件最先发现，写组件的 id */
      noticedBy: string;
      userSees: string;
      /** 触发哪条告警，写 alerts 里的名字 */
      alert: string;
    }
  >;
}
