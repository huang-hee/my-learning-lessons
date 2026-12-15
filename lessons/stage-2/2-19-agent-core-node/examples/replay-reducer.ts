// 客户端怎样用事件还原界面状态：把事件当作 reducer 的 action，按序号依次应用。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/replay-reducer.ts
//
// 事件内容按规格的格式手写，是一次 tool-approval 场景的精简版（省略了 run_id、at 等字段）。

interface RunEvent {
  seq: number;
  type: string;
  data: Record<string, string>;
}

const events: RunEvent[] = [
  { seq: 1, type: 'run.started', data: {} },
  { seq: 2, type: 'message.delta', data: { delta: '好的，' } },
  { seq: 3, type: 'message.delta', data: { delta: '我来保存。' } },
  { seq: 4, type: 'message.completed', data: { content: '好的，我来保存。' } },
  { seq: 5, type: 'tool.requested', data: { name: 'save_note' } },
  { seq: 6, type: 'tool.approval_required', data: { name: 'save_note' } },
  { seq: 7, type: 'tool.approval_resolved', data: { decision: 'approve' } },
  { seq: 8, type: 'tool.completed', data: {} },
  { seq: 9, type: 'message.delta', data: { delta: '已保存' } },
  { seq: 10, type: 'message.completed', data: { content: '已保存' } },
  { seq: 11, type: 'run.completed', data: { output: '已保存' } },
];

// region reducer
interface View {
  lastSeq: number;
  status: string;
  text: string;
  /** 工具卡片：显示哪个工具、处在哪一步 */
  tool: { name: string; state: string } | null;
}

const initial: View = { lastSeq: 0, status: 'queued', text: '', tool: null };

function reduce(view: View, event: RunEvent): View {
  const next = { ...view, lastSeq: event.seq };
  switch (event.type) {
    case 'run.started':
      return { ...next, status: 'running' };
    case 'message.delta':
      return { ...next, text: view.text + event.data.delta }; // 追加：同一个事件应用两次，文字就重复
    case 'tool.requested':
      return { ...next, tool: { name: event.data.name ?? '', state: '已请求' } };
    case 'tool.approval_required':
      return {
        ...next,
        status: 'waiting_approval',
        tool: { name: view.tool?.name ?? '', state: '等待确认' },
      };
    case 'tool.approval_resolved':
      return {
        ...next,
        status: 'running',
        tool: { name: view.tool?.name ?? '', state: event.data.decision ?? '' },
      };
    case 'tool.completed':
      return { ...next, tool: { name: view.tool?.name ?? '', state: '已完成' } };
    case 'run.completed':
      return { ...next, status: 'completed' };
    default:
      return next; // 不认识或不影响界面的事件只推进序号
  }
}
// endregion reducer

// region run
const show = (view: View) =>
  `status=${view.status}，lastSeq=${view.lastSeq}，` +
  `工具=${view.tool === null ? '无' : `${view.tool.name} ${view.tool.state}`}，文字=「${view.text}」`;

const full = events.reduce(reduce, initial);
console.log(`① 从头回放 11 个事件：${show(full)}`);

const beforeDrop = events.slice(0, 6).reduce(reduce, initial);
console.log(`② 收到第 6 个事件后断线：${show(beforeDrop)}`);

const resumed = events.filter((event) => event.seq > beforeDrop.lastSeq).reduce(reduce, beforeDrop);
console.log(`③ 带 Last-Event-ID: 6 重连，只应用 7～11：${show(resumed)}`);

const replayedAll = events.reduce(reduce, beforeDrop);
console.log(`④ 重连时从头再收一遍、不按序号去重：${show(replayedAll)}`);
// endregion run
