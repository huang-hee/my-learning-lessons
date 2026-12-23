/**
 * 设计文档的格式。文字怎么写随你，名字、箭头、公式和恢复步骤要能对得上。
 * 这个文件不用改，填 design.ts。
 */

/** 题目里的八份数据 */
export type DataName =
  /** 服务端已保存的图，每存一次版本加 1 */
  | 'savedGraph'
  /** 正在编辑、还没保存的图 */
  | 'draftGraph'
  /** 撤销和重做的历史 */
  | 'history'
  /** 选中了哪些节点 */
  | 'selection'
  /** 平移和缩放 */
  | 'viewport'
  /** 打开的是哪张图、在看哪次运行 */
  | 'openGraph'
  /** 运行服务写下的事件，每次运行从 1 开始连续编号 */
  | 'runEvents'
  /** 由运行事件算出来的节点状态 */
  | 'nodeStatus';

/** 刷新之后去哪里找回来 */
export type Home =
  /** 服务端存着整份，再取一次 */
  | 'server'
  /** 从事件重新算一遍 */
  | 'events'
  /** 地址栏 */
  | 'address'
  /** 这台电脑的浏览器存储 */
  | 'device'
  /** 只在内存里，刷新就没了 */
  | 'memory';

export interface Component {
  id: string;
  side: 'browser' | 'server';
  /** 一句话说它负责什么、不做什么 */
  duty: string;
  /**
   * 由它写入的数据。每份数据只能有一个写入者；
   * 图的草稿和节点状态分给两个组件，运行事件出了岔子才不会碰到图
   */
  writes: DataName[];
  /** 它要用到或显示、但不由它写的数据 */
  reads: DataName[];
}

/** 一条数据流：数据从 from 送到 to */
export interface Flow {
  from: string;
  to: string;
  carries: DataName[];
}

/** 题目给的规模。面试官会换掉其中的数字 */
export interface Scale {
  nodes: number;
  edges: number;
  /** 一个节点、一条连线存成 JSON 的平均字节数 */
  nodeBytes: number;
  edgeBytes: number;
  /** 撤销保留多少步，一步平均改动几个节点 */
  undoSteps: number;
  nodesPerStep: number;
  /** 数组里放一个对象引用占的字节数 */
  refBytes: number;
  /** 同时在编辑的人数，隔多少秒自动保存一次 */
  editors: number;
  autosaveSeconds: number;
  /** 一次运行每秒的事件数，断线多少秒后才连回来 */
  eventsPerSecond: number;
  offlineSeconds: number;
}

export interface Estimates {
  /** 一张图存成 JSON 有多大（字节） */
  archiveBytes: (scale: Scale) => number;
  /** 每次自动保存都传整张图时，服务端每秒收到多少字节 */
  fullSaveBytesPerSecond: (scale: Scale) => number;
  /** 每一步记一份节点和连线的数组、没改的对象共用时，撤销历史占多少字节 */
  sharedHistoryBytes: (scale: Scale) => number;
  /** 断线再连回来，要补多少条运行事件 */
  replayEvents: (scale: Scale) => number;
}

export type EndpointName =
  | 'load-graph'
  | 'save-graph'
  | 'start-run'
  /** 取一次运行现在的样子，页面刚打开时用 */
  | 'load-run'
  /** 从某个序号之后接着收事件 */
  | 'run-events';

/** 接口里要紧的字段，其余的不用写 */
export type Field =
  | 'graphId'
  | 'graph'
  /** 图保存后的版本号 */
  | 'version'
  /** 这次编辑从哪一版开始 */
  | 'baseVersion'
  | 'idempotencyKey'
  | 'runId'
  /** 每个节点现在的状态，算到第 lastSeq 条事件为止 */
  | 'nodeStates'
  | 'lastSeq'
  /** 从这个序号之后开始补发 */
  | 'afterSeq'
  | 'seq'
  | 'nodeId'
  | 'nodeState';

/** 发送的字段从哪里来：地址栏、本地草稿、发起时新生成并在重试时沿用的键，或某个接口返回过的字段 */
export type Source = 'address' | 'draft' | 'new-key' | `${EndpointName}.${Field}`;

export interface Endpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  path: string;
  /** 一个字段可能先后有两个来处，写成数组 */
  sends: Partial<Record<Field, Source | Source[]>>;
  returns: Field[];
  /** 状态码 → 前端接着做什么 */
  errors: Record<number, string>;
}

/** 保存出了岔子之后的动作，按数组顺序执行。遇到版本冲突会从头再走一遍 */
export type SaveStep =
  /** 读服务端当前的版本和内容，不动本地草稿 */
  | 'read-latest'
  /** 比较编辑起点、本地草稿、服务端当前三份：不同节点的改动合到一起，同一节点改得不一样的留着待定 */
  | 'compare'
  /** 把两份内容摆出来，由人决定留哪个 */
  | 'ask-user'
  /** 带上编辑起点的版本保存，服务端已经是别的版本时拒绝 */
  | 'put-if-match'
  /** 不带版本直接保存 */
  | 'put-force'
  /** 丢掉本地草稿，换成服务端的内容 */
  | 'take-remote';

/** 画布怎样处理运行事件 */
export interface RunViewPolicy {
  /** 来的序号不是下一个 */
  onGap: 'stop-and-refetch' | 'skip-missing';
  /** 补取从哪里开始 */
  refetchFrom: 'last-applied' | 'last-received' | 'start';
  /** 来了已经算过的序号 */
  onRepeat: 'ignore' | 'apply';
  /** 运行已经结束，又来了事件 */
  afterEnd: 'ignore' | 'apply';
  /** 服务端也拿不出缺的那一条 */
  neverFound: 'show-unknown' | 'show-failed' | 'keep-waiting';
}

export type Service = 'graph-service' | 'run-service' | 'event-stream';
export type UserAction = 'edit' | 'undo' | 'save' | 'start-run' | 'watch-run';

export interface Design {
  components: Component[];
  flows: Flow[];
  homes: Record<DataName, Home>;
  estimates: Estimates;
  endpoints: Record<EndpointName, Endpoint>;
  recovery: {
    /** 保存时发现同事已经存过新版本 */
    conflict: SaveStep[];
    /** 保存发出去了，没有收到响应 */
    lostReply: SaveStep[];
  };
  runView: RunViewPolicy;
  /** 这个服务不可用时，停用哪些操作、告诉用户什么 */
  whenDown: Record<Service, { stops: UserAction[]; tells: string }>;
}
