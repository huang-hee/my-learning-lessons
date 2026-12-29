// 案例 A 差旅报销的场景评估表
import type { Scenario } from '../../solution/src/forms.ts';

type Reads = '差旅制度' | '报销申请' | '例外批准件';
type Writes = '审批结果';

// #region first
export const scenarios: Scenario<Reads, Writes, 'inquiries'>[] = [
  {
    id: 'S1',
    name: '住宿标准核对，起草答复',
    user: '报销专员许宁，发出前由本人确认',
    reads: ['差旅制度', '报销申请'],
    writes: [],
    evidence: ['I1', 'I2'],
    value: {
      weekly: { count: 40, metric: 'inquiries' },
      minutes: { each: 6, from: 'M8 掐表记录' },
      saveable: {
        low: 0.2,
        high: 0.7,
        basis: '假设：找版本的时间能省，确认的时间省不了',
      },
      weakest: '可省比例没有试过，试点时照样掐表再算一次',
    },
    difficulty: { level: '低', because: '制度已经有带版本的只读接口，答复由专员确认' },
    decision: '首轮',
    reason: '件数和用时都量过，只读，答错了专员能拦下来',
    next: {
      owner: '许宁',
      action: '把最近 10 条咨询的正确答案标出来',
      due: '2026-07-13',
    },
  },
  // #endregion first
  // #region rest
  {
    id: 'S2',
    name: '提醒例外单缺哪份附件',
    user: '财务规则负责人高远',
    reads: ['报销申请', '例外批准件'],
    writes: [],
    evidence: ['I3'],
    value: { unknown: '只有专员挑出来的 2 张单，不知道同一周一共有多少张例外单' },
    difficulty: { level: '中', because: '要分清「有批准没附上」和「根本没批」两种情况' },
    decision: '补证据',
    reason: '手挑的样本能说明有哪几种情况，说明不了占多少',
    next: {
      owner: '高远',
      action: '拉出上一周全部例外单，数出缺附件的',
      due: '2026-07-14',
    },
  },
  {
    id: 'S3',
    name: '自动审批并写回结果',
    user: '没有人确认',
    reads: ['差旅制度', '报销申请'],
    writes: ['审批结果'],
    evidence: ['I4'],
    value: { unknown: '即使能省很多时间，也过不了权限这一关，先不估' },
    difficulty: { level: '高', because: '要改权限，还要改谁为审批结果负责' },
    decision: '否决',
    reason: '试点账号没有写权限，最终审批必须由人确认',
    next: {
      owner: '审批负责人 秦岚',
      action: '审批权限有变化时再来评估',
      due: '2026-09-30',
    },
  },
];
// #endregion rest
