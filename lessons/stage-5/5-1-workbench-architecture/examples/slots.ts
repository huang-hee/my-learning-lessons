/** 时间线里要出现审批表单，但 run 和 approval 互不依赖：由 app 把表单传进去 */

// region run
/** run 模块：只留一个位置，不知道会放什么进来 */
interface Step {
  title: string;
  status: string;
  callId?: string;
}

function Timeline(steps: readonly Step[], renderApproval?: (callId: string) => string): string {
  return steps
    .map(({ title, status, callId }) => {
      const row = `  ${title}：${status}`;
      return callId && renderApproval ? `${row}\n    ${renderApproval(callId)}` : row;
    })
    .join('\n');
}
// endregion run

// region approval
/** approval 模块：不知道自己被放在时间线里 */
const ApprovalForm = (callId: string) => `[批准 ${callId}] [拒绝 ${callId}]`;
// endregion approval

// region app
/** app 模块：唯一同时认识两边的地方 */
const steps: Step[] = [
  { title: '检索制度', status: '已完成' },
  { title: '保存笔记', status: '等待确认', callId: 'call_2' },
];
console.log(`实时页\n${Timeline(steps, ApprovalForm)}`);
console.log(`回放页\n${Timeline(steps)}`);
// endregion app
