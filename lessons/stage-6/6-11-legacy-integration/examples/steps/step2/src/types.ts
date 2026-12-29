// #region contract
/** 一条住宿标准。金额单位写在名字里，日期是当地日历上的一天，不带时区 */
export interface LodgingStandard {
  /** 老系统的序号。编号一律当文字存，不做加减 */
  sourceId: string;
  city: string;
  grade: string;
  /** 每晚上限，单位是分 */
  nightlyLimitMinor: number;
  /** YYYY-MM-DD */
  effectiveFrom: string;
  /** 最后有效的一天；null 表示一直有效 */
  effectiveTo: string | null;
  /** 8 位工号；null 表示老系统里没有填 */
  maintainer: string | null;
}

/** 一行原始数据的去向：成为一条标准，或者带着原因进隔离区 */
export type ParsedRow =
  | { ok: true; row: LodgingStandard }
  | {
      ok: false;
      sourceId: string;
      /** 坏行里还认得出的城市和职级，只用来提示「这里有一行没弄清」 */
      city: string | null;
      grade: string | null;
      reason: string;
    };
// #endregion contract

// #region client
export interface LegacyPage {
  /** 老系统说一共有多少行 */
  total: number;
  /** 这一页的原始行，还没有解析 */
  lines: string[];
}

export interface LegacyClient {
  /** 页码从 1 开始；超过最后一页时 lines 是空数组 */
  fetchPage(page: number): Promise<LegacyPage>;
}

/** 限速和退避用的时钟。判题换成拨得动的假时钟，所以等待一律用 sleep，不直接用 setTimeout */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type LegacyErrorCode =
  | 'auth' // 账号或密码不对，重试没有用
  | 'unavailable' // 试了几次都不行：超时、断线、500、一直限流
  | 'protocol'; // 响应看不懂，和约定的格式不一样

export class LegacyError extends Error {
  readonly code: LegacyErrorCode;
  constructor(code: LegacyErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LegacyError';
    this.code = code;
  }
}
// #endregion client
