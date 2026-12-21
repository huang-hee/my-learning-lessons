import { deps } from './fixtures.ts';
import { executeFlow } from './index.ts';

for (const request of [
  { requestId: 'demo-chat', userId: 'alice', flow: 'chat' as const, input: '总结今天的任务' },
  { requestId: 'demo-kb', userId: 'alice', flow: 'knowledge' as const, input: '查询报销标准' },
  {
    requestId: 'demo-approval',
    userId: 'alice',
    flow: 'enterprise' as const,
    input: '申请采购审批',
  },
])
  console.log(JSON.stringify(executeFlow(request, deps)));
