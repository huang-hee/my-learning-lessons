import type * as Forms from './forms.ts';

// #region case
/** 材料编号，对应 materials/ 里文件名的开头 */
export type Source = 'MAIL' | 'V1' | 'V2' | 'V3' | 'V4' | 'V5' | 'V6';

/**
 * 能从工单导出数出来的件数：reports 有效报修，duplicates 其中重复的，
 * originals 去掉重复之后的，followUp 其中需要补问的
 */
export type Metric = 'reports' | 'duplicates' | 'originals' | 'followUp';

export type Reads = '报修文字' | '报修照片' | '保修表' | '结算单' | '发票';
export type Writes = '派单' | '结算签字' | '付款';
// #endregion case

export type Evidence = Forms.Evidence<Source>;
export type Conflict = Forms.Conflict<Metric>;
export type Scenario = Forms.Scenario<Reads, Writes, Metric>;
export type Scope = Forms.Scope;
