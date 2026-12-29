// 案例 A 差旅报销的证据表。原话来自访谈二和同一天的另外三场访谈，材料编号见 case-notes.tsv
import type { Conflict, Evidence } from '../../solution/src/forms.ts';

type Source = '申请人' | '报销专员' | '财务规则负责人' | '审批负责人' | '报销主管';

// #region evidence
export const evidence: Evidence<Source>[] = [
  {
    id: 'I1',
    source: '申请人',
    quote: '我在群里找到一张截图，说住宿上限是每晚500元，就把它附上了。',
    kind: '转述',
    shows: '申请人手上的数字来自一张没有版本的截图（M3）',
  },
  {
    id: 'I2',
    source: '报销专员',
    quote: '我得查规则在入住日有没有生效，A17 那天按每晚 650 元核对。',
    kind: '亲历',
    shows: '专员按入住日找版本，A17 的条件可以用 M1、M2 核对',
  },
  {
    id: 'I3',
    source: '财务规则负责人',
    quote: '超限我得看活动例外的书面批准。没有批准证据，我只能挂起。',
    kind: '亲历',
    shows: '例外单缺附件时停在这一步（M4、M5）',
  },
  {
    id: 'I4',
    source: '审批负责人',
    quote: '退回或通过都要我确认，试点账号没有写审批结果的权限。',
    kind: '亲历',
    shows: '自动审批在现有权限下做不了（M6）',
  },
];
// #endregion evidence

// #region conflicts
export const conflicts: Conflict<'inquiries'>[] = [
  {
    topic: 'A17 的住宿上限是 500 还是 650',
    sides: ['I1', 'I2'],
    status: '已查清',
    finding: '7 月 2 日入住，适用 7 月 1 日生效的第 2 版，每晚 650 元（M1、M2）',
    owner: '报销专员 许宁',
    due: '2026-07-09',
  },
  {
    topic: '例外单的书面批准由谁签发',
    sides: ['I3', 'I4'],
    status: '待核对',
    finding:
      '高远只看有没有批准件，秦岚只管通过和退回，没有人说得出由谁签发。查清之前例外单照旧走人工',
    owner: '财务规则负责人 高远',
    due: '2026-07-14',
  },
];
// #endregion conflicts
