import type { AgentSnapshot, ReplayApi, Run, RunEvent, Scope } from './model.ts';

export const scopes: readonly [Scope, Scope, Scope] = [
  { tenantId: 'g2-demo', tenantName: '晴川商旅', workspaceId: 'hq', workspaceName: '运营中心' },
  { tenantId: 'g2-demo', tenantName: '晴川商旅', workspaceId: 'travel', workspaceName: '差旅复核' },
  { tenantId: 'g7-demo', tenantName: '海岬商贸', workspaceId: 'hq', workspaceName: '运营中心' },
];

export function scopeKey(scope: Scope): string {
  return JSON.stringify([scope.tenantId, scope.workspaceId]);
}

export const versionOne: AgentSnapshot = {
  projectId: 'travel-check',
  projectName: '差旅核对助手',
  version: 1,
  instructions: '核对差旅金额并列出差额。',
  tools: ['calculator'],
};
export const versionTwo: AgentSnapshot = {
  ...versionOne,
  version: 2,
  instructions: '核对差旅金额并在批准后保存笔记。',
  tools: ['calculator', 'save_note'],
};

function recorded(...texts: string[]): readonly RunEvent[] {
  return texts.map((text, index) => ({ seq: index + 1, text }));
}

const initialRecords = new Map<string, readonly Run[]>([
  [
    scopeKey(scopes[0]),
    [
      {
        id: 'run-1',
        title: '周一差旅核对',
        events: recorded('运行已受理', '差额已计算'),
        agentSnapshot: versionOne,
      },
      {
        id: 'run-2',
        title: '周二差旅核对',
        events: recorded('运行已受理', '已提出保存申请'),
        agentSnapshot: versionTwo,
      },
      {
        id: 'run-3',
        title: '回退后差旅核对',
        events: recorded('运行已受理', '差额已计算'),
        agentSnapshot: versionOne,
      },
      { id: 'legacy', title: '早期手工核对', events: recorded('运行已受理') },
    ],
  ],
  [
    scopeKey(scopes[1]),
    [{ id: 'run-1', title: '华东高铁复核', events: recorded('复核队列已接收') }],
  ],
  [
    scopeKey(scopes[2]),
    [{ id: 'run-1', title: '海岬采购记录', events: recorded('采购记录已加载') }],
  ],
]);

interface Pending {
  scope: string;
  succeed(): void;
  fail(): void;
}

export function createReplayFixture() {
  const held = new Set<string>();
  const requests: Pending[] = [];
  const subscriptions: {
    key: string;
    runId: string;
    closed: boolean;
    send(event: RunEvent): void;
  }[] = [];
  const records = new Map(initialRecords);
  let current = versionTwo;

  const api: ReplayApi = {
    listRuns(scope) {
      const key = scopeKey(scope);
      const rows = records.get(key) ?? [];
      if (!held.delete(key)) return Promise.resolve(rows);
      // 模拟结果已在传输中，调用方发出取消信号后，仍可以手动交付这个结果。
      return new Promise((resolve, reject) => {
        requests.push({
          scope: key,
          succeed: () => resolve(rows),
          fail: () => reject(new Error('运行列表暂时不可用')),
        });
      });
    },
    subscribe(scope, runId, send) {
      const sub = { key: scopeKey(scope), runId, send, closed: false };
      subscriptions.push(sub);
      return () => {
        sub.closed = true;
      };
    },
    currentVersion(projectId) {
      return current.projectId === projectId ? current : undefined;
    },
  };

  return {
    api,
    holdNext(scope: Scope) {
      held.add(scopeKey(scope));
    },
    /** 同一个工作区有多个待完成请求时，默认交付最早的一个。 */
    settle(scope: Scope, result: 'ok' | 'error' = 'ok', which: 'first' | 'last' = 'first') {
      const matches = (pending: Pending) => pending.scope === scopeKey(scope);
      const index =
        which === 'first' ? requests.findIndex(matches) : requests.findLastIndex(matches);
      const pending = index === -1 ? undefined : requests.splice(index, 1)[0];
      if (!pending) return false;
      if (result === 'ok') pending.succeed();
      else pending.fail();
      return true;
    },
    activeSubscriptions() {
      return subscriptions.filter((sub) => !sub.closed).length;
    },
    emit(scope: Scope, runId: string, text: string) {
      const key = scopeKey(scope);
      const rows = records.get(key) ?? [];
      const run = rows.find((row) => row.id === runId);
      if (!run) return;
      // 事件先写进记录再推送，之后读到的列表也包含它。
      const event = { seq: run.events.length + 1, text };
      records.set(
        key,
        rows.map((row) => (row === run ? { ...run, events: [...run.events, event] } : row)),
      );
      // 允许将已排队的事件交给停止订阅前保存的回调，验证组件仍能隔离它。
      for (const sub of subscriptions) {
        if (sub.key === key && sub.runId === runId) sub.send(event);
      }
    },
    publish(version: AgentSnapshot) {
      current = version;
    },
  };
}
