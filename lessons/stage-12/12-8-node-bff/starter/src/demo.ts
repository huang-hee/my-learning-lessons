import { createHandler } from './index.ts';

const now = () => '2030-01-02T03:04:05.000Z';
const edgeToken = 'lesson-edge';
let nextId = 0;
const mockRun = {
  id: 'run-1',
  sessionId: '',
  input: '',
  status: 'waiting_approval' as const,
  createdAt: now(),
  lastSeq: 1,
};

const handle = createHandler({
  edgeToken,
  now,
  newSessionId: () => `session-${++nextId}`,
  workspaces: [
    { id: 'ws-ops', name: '运营中心', tenantId: 'ops', subjectId: 'operator' },
    { id: 'ws-audit', name: '审计中心', tenantId: 'audit', subjectId: 'operator' },
  ],
  agent: {
    startRun: (sessionId, input) => {
      mockRun.sessionId = sessionId;
      mockRun.input = input;
      return Promise.resolve(mockRun);
    },
    decideApproval: (_runId, callId, decision) =>
      Promise.resolve(
        callId === 'call-1'
          ? { ...mockRun, lastSeq: 2, status: decision === 'approve' ? 'running' : 'cancelled' }
          : undefined,
      ),
  },
});

async function send(path: string, body?: unknown, subjectId = 'operator'): Promise<Response> {
  const context = {
    requestId: 'req-demo',
    tenantId: 'ops',
    subjectId,
    scopes: ['runs:read', 'runs:write', 'approvals:write'],
  };
  const response = await handle(
    new Request(`http://lesson.local${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-edge-token': edgeToken,
        'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  console.log(response.status, JSON.stringify(await response.clone().json()));
  return response;
}

console.log('第 1 幕　工作区按租户和主体过滤');
await send('/v1/workspaces');

console.log('第 2 幕　创建后读回自己的会话');
const sessionResponse = await send('/v1/sessions', {
  workspaceId: 'ws-ops',
  title: '复核采购申请',
});
await send('/v1/sessions?workspaceId=ws-ops');
await send('/v1/sessions?workspaceId=ws-ops', undefined, 'reviewer');

console.log('第 3 幕　运行创建与工具审批');
const session = (await sessionResponse.json()) as { session?: { id: string } };
const runResponse = await send('/v1/runs', {
  sessionId: session.session?.id ?? 'pending-session',
  input: '复核采购',
});
const run = (await runResponse.json()) as { run?: { id: string } };
await send(`/v1/runs/${run.run?.id ?? 'pending-run'}/approvals/call-1`, { decision: 'approve' });
