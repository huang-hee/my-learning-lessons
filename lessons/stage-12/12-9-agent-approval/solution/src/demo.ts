import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Core } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'mll-12-9-demo-'));
const db = join(dir, 'core.sqlite');
const owner = 'operations';

function start(core: Core, key: string): { id: string; call: string } {
  const answer = core.create(owner, key, '记录值班交接');
  if (!('run' in answer)) throw new Error(`创建任务返回 ${answer.status}`);
  const call = core.requestNote(owner, answer.run.id, '报警已经核对');
  if (!call) throw new Error('模拟工具未进入待审批状态');
  return { id: answer.run.id, call };
}

async function eventNames(core: Core, id: string, after: number): Promise<string> {
  const body = await core.events(owner, id, after).text();
  return (
    Array.from(body.matchAll(/^event: (.+)$/gm), (line) => line[1]).join(' → ') || '没有收到事件'
  );
}

try {
  const core = new Core(db);
  let interrupted: string;
  try {
    console.log('第 1 幕　响应丢失后重试');
    const first = core.create(owner, 'new-run', '记录值班交接');
    const replay = core.create(owner, 'new-run', '记录值班交接');
    const same = 'run' in first && 'run' in replay && first.run.id === replay.run.id;
    console.log(`创建 ${first.status}，重试 ${replay.status}，同一任务：${same ? '是' : '否'}`);

    console.log('第 2 幕　工具请求人工批准');
    const approved = start(core, 'approve-note');
    const waiting = core.read(owner, approved.id);
    console.log(
      `审批前：${waiting?.status}，已写笔记：${core.savedNote(owner, approved.id) ?? '无'}`,
    );
    const approval = core.decide(owner, approved.id, approved.call, 'approve');
    console.log(`批准 ${approval.status}，已写笔记：${core.savedNote(owner, approved.id) ?? '无'}`);
    console.log(`游标 3 之后：${await eventNames(core, approved.id, 3)}`);
    const rejected = start(core, 'reject-note');
    const rejection = core.decide(owner, rejected.id, rejected.call, 'reject');
    console.log(
      `拒绝 ${rejection.status}，已写笔记：${core.savedNote(owner, rejected.id) ?? '无'}`,
    );

    console.log('第 3 幕　取消等待中的任务');
    const cancelled = start(core, 'cancel-note');
    core.cancel(owner, cancelled.id);
    const late = core.decide(owner, cancelled.id, cancelled.call, 'approve');
    console.log(`任务状态：${core.read(owner, cancelled.id)?.status}，迟到的批准：${late.status}`);

    console.log('第 4 幕　重开同一个数据库');
    interrupted = start(core, 'interrupted-note').id;
  } finally {
    core.close();
  }

  const reopened = new Core(db);
  try {
    console.log(`任务状态：${reopened.read(owner, interrupted)?.status}`);
    console.log(`游标 3 之后：${await eventNames(reopened, interrupted, 3)}`);
  } finally {
    reopened.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
