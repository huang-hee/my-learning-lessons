// 一条上报长什么样，采集端和接收端共用。这个文件是现成的，练习里不用改。

/** 错误是从哪里收到的 */
export type Source = 'script' | 'promise' | 'render' | 'resource' | 'handled';

// region error-info
export type ErrorInfo = {
  /** 登记过的类名，例如 TypeError */
  type: string;
  /** 登记过的业务代号，例如 model_timeout */
  code?: string;
  /** 登记过的句式：* is not defined。认不出的只写长度：[unrecognized, 23 chars] */
  message?: string;
  /** 认不出的消息才有。同一次访问里消息相同，它就相同；推不回原文 */
  digest?: string;
  /**
   * 自己站点里的位置，从抛出的地方往外，最多 5 层：/assets/index-B1xK9vQ2.js:1:20344。
   * 对不上文件命名规则的只写长度：unlisted(24)
   */
  frames: string[];
  /** 渲染错误才有：出错的组件和它的上级，名字加位置：RunPanel /assets/index-B1xK9vQ2.js:1:7693 */
  components?: string[];
  /** 同一处错误算出来相同，用来合并和计数 */
  fingerprint: string;
};
// endregion error-info

export type FieldValue = string | number | boolean;
export type Fields = Record<string, FieldValue>;

// region context
/** 出事时的环境，由 app 提供。编号都是系统生成的，不含用户填的内容 */
export type Context = {
  release: string;
  /** 路由模板，不是地址：/runs/:runId */
  route: string;
  /** 每次打开页面随机生成，不对应某个用户 */
  visitId: string;
  sessionId?: string;
  runId?: string;
  /** 和服务端日志对得上的追踪编号 */
  traceId?: string;
};
// endregion context

/** 出错之前的一步操作。ago 是它发生在上报之前多少毫秒 */
export type Crumb = { name: string; ago: number; data: Fields };

// region report
export type Report = Context & {
  id: string;
  at: number;
  kind: 'error' | 'action' | 'metric';
  name: string;
  /** 合并了几次。看板上的次数是 count ÷ rate 的和 */
  count: number;
  /** 抽样率。1 表示全部上报 */
  rate: number;
  /** 这条之前丢了几条没能报上来 */
  dropped?: number;
  data?: Fields;
  source?: Source;
  error?: ErrorInfo;
  trail?: Crumb[];
};
// endregion report

export const LIMIT = { queue: 40, batch: 8, trail: 20, frames: 5 };

export const COLLECT = '/__monitor/events';
