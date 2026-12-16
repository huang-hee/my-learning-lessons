// 一次真实任务的全部事件：启动 Agent 服务的参考实现（2.19）和模拟模型，
// 输入「[[scenario:tool-approval]] 帮我记一下购物清单」，批准 save_note 后录下的事件流。
import type { AgentEvent } from './events.ts';

export const recordedEvents: AgentEvent[] = [
  {
    seq: 1,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'run.started',
    at: '2026-12-15T22:58:00.460Z',
    data: {},
  },
  {
    seq: 2,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'tool.requested',
    at: '2026-12-15T22:58:00.640Z',
    data: {
      call_id: 'call_Qk-pDoTn5hzcPQPr',
      name: 'save_note',
      arguments: { title: '购物清单', content: '牛奶、鸡蛋、面包' },
    },
  },
  {
    seq: 3,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'tool.approval_required',
    at: '2026-12-15T22:58:00.641Z',
    data: {
      call_id: 'call_Qk-pDoTn5hzcPQPr',
      name: 'save_note',
      arguments: { title: '购物清单', content: '牛奶、鸡蛋、面包' },
    },
  },
  {
    seq: 4,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'tool.approval_resolved',
    at: '2026-12-15T22:58:03.551Z',
    data: {
      call_id: 'call_Qk-pDoTn5hzcPQPr',
      decision: 'approve',
      arguments: { title: '购物清单', content: '牛奶、鸡蛋、面包' },
    },
  },
  {
    seq: 5,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'tool.completed',
    at: '2026-12-15T22:58:03.551Z',
    data: { call_id: 'call_Qk-pDoTn5hzcPQPr', result: { note_id: 'note_7B6qanOeZMV92Kae' } },
  },
  {
    seq: 6,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'message.delta',
    at: '2026-12-15T22:58:03.574Z',
    data: { message_id: 'msg_MIus0xsJZ_rcxT07', delta: '已保存' },
  },
  {
    seq: 7,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'message.completed',
    at: '2026-12-15T22:58:03.616Z',
    data: { message_id: 'msg_MIus0xsJZ_rcxT07', content: '已保存' },
  },
  {
    seq: 8,
    run_id: 'run_PNgDobQqDJSUjF1G',
    type: 'run.completed',
    at: '2026-12-15T22:58:03.617Z',
    data: { output: '已保存' },
  },
];
