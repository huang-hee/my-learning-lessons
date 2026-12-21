import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

type Status = 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
type Decision = 'approve' | 'reject';
type Approval = {
  callId: string;
  arguments: { title: string; content: string };
  decision?: Decision;
};
type Event = {
  seq: number;
  run_id: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
};
type StoredRun = {
  id: string;
  input: string;
  status: Status;
  events: Event[];
  approval?: Approval;
  note?: string;
};
type Run = { id: string; input: string; status: Status; last_seq: number };
type Rejected = { status: 404 | 409; code: string };
type Mutation = { status: 200 | 201; run: Run } | Rejected;

function view({ id, input, status, events }: StoredRun): Run {
  return { id, input, status, last_seq: events.length };
}

function append(run: StoredRun, type: string, data: Event['data'] = {}): void {
  run.events.push({
    seq: run.events.length + 1,
    run_id: run.id,
    type,
    at: new Date().toISOString(),
    data,
  });
}

export class Core {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        request_key TEXT,
        snapshot TEXT NOT NULL,
        UNIQUE (owner, request_key)
      )
    `);
    this.recover();
  }

  close(): void {
    this.db.close();
  }

  private isTerminal(status: Status): boolean {
    return status === 'completed' || status === 'failed' || status === 'cancelled';
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private load(owner: string, id: string): StoredRun | undefined {
    const row = this.db
      .prepare('SELECT snapshot FROM runs WHERE owner = ? AND id = ?')
      .get(owner, id);
    return row ? (JSON.parse(String(row.snapshot)) as StoredRun) : undefined;
  }

  private findRequest(owner: string, key: string): StoredRun | undefined {
    const row = this.db
      .prepare('SELECT snapshot FROM runs WHERE owner = ? AND request_key = ?')
      .get(owner, key);
    return row ? (JSON.parse(String(row.snapshot)) as StoredRun) : undefined;
  }

  private insert(owner: string, key: string | null, input: string): StoredRun {
    const run: StoredRun = { id: `run_${randomUUID()}`, input, status: 'queued', events: [] };
    this.db
      .prepare('INSERT INTO runs (id, owner, request_key, snapshot) VALUES (?, ?, ?, ?)')
      .run(run.id, owner, key, JSON.stringify(run));
    return run;
  }

  private save(run: StoredRun): void {
    this.db.prepare('UPDATE runs SET snapshot = ? WHERE id = ?').run(JSON.stringify(run), run.id);
  }

  read(owner: string, id: string): Run | undefined {
    const run = this.load(owner, id);
    return run && view(run);
  }

  savedNote(owner: string, id: string): string | undefined {
    return this.load(owner, id)?.note;
  }

  // region 重试提交
  create(owner: string, key: string, input: string): Mutation {
    return this.transaction(() => {
      const existing = this.findRequest(owner, key);
      if (existing) {
        if (existing.input !== input) return { status: 409, code: 'idempotency_conflict' };
        return { status: 200, run: view(existing) };
      }
      return { status: 201, run: view(this.insert(owner, key, input)) };
    });
  }
  // endregion 重试提交

  // 模拟执行器消费 queued 任务，并提出一次 save_note 调用。
  requestNote(owner: string, id: string, content: string): string | undefined {
    const run = this.load(owner, id);
    if (!run || run.status !== 'queued') return undefined;

    const callId = `call_${randomUUID()}`;
    const proposal = {
      call_id: callId,
      name: 'save_note',
      arguments: { title: '运营记录', content },
    };
    append(run, 'run.started');
    append(run, 'tool.requested', proposal);
    run.status = 'waiting_approval';
    run.approval = { callId, arguments: proposal.arguments };
    append(run, 'tool.approval_required', proposal);
    this.save(run);
    return callId;
  }

  // region 审批决策
  decide(owner: string, id: string, callId: string, decision: Decision): Mutation {
    const run = this.load(owner, id);
    const approval = run?.approval;
    if (!run || approval?.callId !== callId) return { status: 404, code: 'not_found' };

    if (approval.decision) {
      if (approval.decision !== decision) return { status: 409, code: 'approval_conflict' };
      return { status: 200, run: view(run) };
    }
    if (run.status !== 'waiting_approval') return { status: 409, code: 'run_not_waiting_approval' };

    approval.decision = decision;
    run.status = 'running';
    append(run, 'tool.approval_resolved', {
      call_id: callId,
      decision,
      arguments: approval.arguments,
    });
    finishNote(run, approval);
    this.save(run);
    return { status: 200, run: view(run) };
  }
  // endregion 审批决策

  // region 取消任务
  cancel(owner: string, id: string): Mutation {
    const run = this.load(owner, id);
    if (!run) return { status: 404, code: 'not_found' };
    if (!this.isTerminal(run.status)) {
      run.status = 'cancelled';
      append(run, 'run.cancelled');
      this.save(run);
    }
    return { status: 200, run: view(run) };
  }
  // endregion 取消任务

  // region SSE 历史
  events(owner: string, id: string, after = 0): Response {
    const run = this.load(owner, id);
    if (!run) return new Response(null, { status: 404 });
    if (!Number.isSafeInteger(after) || after < 0 || after > run.events.length) {
      return new Response(null, { status: 400 });
    }
    if (this.isTerminal(run.status) && after === run.events.length) {
      return new Response(null, { status: 204 });
    }

    const backlog = run.events.slice(after);
    const frames = backlog.map(
      (event) => `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
    );
    return new Response('retry: 1000\n\n' + frames.join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  }
  // endregion SSE 历史

  // region 重启恢复
  private recover(): void {
    this.transaction(() => {
      for (const row of this.db.prepare('SELECT snapshot FROM runs').all()) {
        const run = JSON.parse(String(row.snapshot)) as StoredRun;
        if (this.isTerminal(run.status)) continue;

        run.status = 'failed';
        append(run, 'run.failed', {
          error: { code: 'server_restarted', message: '服务在任务结束前重启' },
        });
        this.save(run);
      }
    });
  }
  // endregion 重启恢复
}

// region 模拟工具执行
function finishNote(run: StoredRun, approval: Approval): void {
  const call_id = approval.callId;
  if (approval.decision === 'approve') {
    run.note = approval.arguments.content;
    append(run, 'tool.completed', { call_id, result: { note_id: `note_${call_id}` } });
  } else {
    append(run, 'tool.failed', {
      call_id,
      error: { code: 'tool_rejected', message: '操作者拒绝保存' },
    });
  }

  run.status = 'completed';
  append(run, 'run.completed', {
    output: approval.decision === 'approve' ? '已保存笔记' : '笔记未保存',
  });
}
// endregion 模拟工具执行
