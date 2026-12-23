import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { createHandler } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function check(actual: unknown, expected: unknown, message: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${message}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`,
    );
  }
}

const edgeToken = 'test-only';
const createdAt = '2032-06-15T12:30:00.000Z';
const owner = {
  requestId: 'req-1',
  tenantId: 'tenant-x',
  subjectId: 'owner',
  scopes: ['runs:read', 'runs:write', 'approvals:write'],
};
const peer = { ...owner, subjectId: 'peer' };
const otherTenant = { ...owner, tenantId: 'tenant-y' };
const readOnly = { ...owner, scopes: ['runs:read'] };

type Result = {
  status: number;
  data: {
    error?: { code: string; requestId: string };
    workspaces?: unknown;
    session?: { id: string; workspaceId: string; title: string; createdAt: string };
    sessions?: unknown;
    run?: {
      id: string;
      sessionId: string;
      input: string;
      status: string;
      createdAt: string;
      lastSeq: number;
    };
    runs?: unknown;
  };
};

function setup() {
  let nextSession = 0;
  let nextRun = 0;
  let unavailable = false;
  let onDecide: (() => Promise<void>) | undefined;
  const starts: unknown[] = [];
  const decisions: unknown[] = [];
  const upstreamRuns = new Map<string, NonNullable<Result['data']['run']>>();
  const handle = createHandler({
    edgeToken,
    now: () => createdAt,
    newSessionId: () => `s-${++nextSession}`,
    workspaces: [
      { id: 'x-owner', name: '甲运营', tenantId: 'tenant-x', subjectId: 'owner' },
      { id: 'x-peer', name: '甲复核', tenantId: 'tenant-x', subjectId: 'peer' },
      { id: 'y-owner', name: '乙运营', tenantId: 'tenant-y', subjectId: 'owner' },
    ],
    agent: {
      startRun: (sessionId, input, context) => {
        starts.push({ sessionId, input, requestId: context.requestId });
        if (unavailable) return Promise.reject(new Error('测试上游不可用'));
        const run = {
          id: `r-${++nextRun}`,
          sessionId,
          input,
          status: 'waiting_approval' as const,
          createdAt,
          lastSeq: 1,
        };
        upstreamRuns.set(run.id, run);
        return Promise.resolve(run);
      },
      decideApproval: async (runId, callId, decision, context) => {
        decisions.push({ runId, callId, decision, subjectId: context.subjectId });
        await onDecide?.();
        if (unavailable) throw new Error('测试上游不可用');
        const run = upstreamRuns.get(runId);
        if (!run || callId !== 'tool-7') return undefined;
        return {
          ...run,
          status: decision === 'approve' ? 'running' : 'cancelled',
          lastSeq: 2,
        };
      },
    },
  });

  async function send(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      rawBody?: string;
      context?: unknown;
      encodedContext?: string;
      token?: string;
      extraHeaders?: Record<string, string>;
    } = {},
  ): Promise<Result> {
    const headers = {
      'x-edge-token': options.token ?? edgeToken,
      'x-edge-context':
        options.encodedContext ??
        Buffer.from(JSON.stringify(options.context ?? owner)).toString('base64url'),
      ...options.extraHeaders,
    };
    try {
      const response = await handle(
        new Request(`http://test.local${path}`, {
          method: options.method,
          headers,
          body: options.rawBody ?? JSON.stringify(options.body),
        }),
      );
      return { status: response.status, data: (await response.json()) as Result['data'] };
    } catch (error) {
      const actual = error instanceof Error ? error.message : String(error);
      throw new Error(
        `处理 ${path} 时没有得到 JSON 响应\n期望：返回含状态码和 JSON 的响应\n实际：${actual}`,
        { cause: error },
      );
    }
  }

  const session = (workspaceId = 'x-owner') =>
    send('/v1/sessions', { method: 'POST', body: { workspaceId, title: '复核请求' } });

  return {
    send,
    session,
    starts,
    decisions,
    goOffline: () => {
      unavailable = true;
    },
    goOnline: () => {
      unavailable = false;
    },
    /** 上游收到审批、还没有答复时执行 */
    whileDeciding: (action: () => Promise<void>) => {
      onDecide = action;
    },
  };
}

function failure(result: Result, status: number, code: string, requestId: string, message: string) {
  check(
    [result.status, result.data.error?.code, result.data.error?.requestId],
    [status, code, requestId],
    message,
  );
}

test('只从通过内部校验的头读取请求上下文', async () => {
  const { send } = setup();
  for (const bad of [
    { token: '' },
    { token: 'wrong-key' },
    { encodedContext: '' },
    { encodedContext: '!?' },
    { context: { ...owner, subjectId: ' ' } },
    { context: { ...owner, requestId: '' } },
    { context: { ...owner, scopes: [null] } },
  ]) {
    failure(
      await send('/v1/unknown', bad),
      401,
      'unauthorized',
      'untrusted',
      '内部凭据或上下文无效',
    );
  }

  failure(
    await send('/v1/unknown', {
      context: { ...owner, requestId: 'verified' },
      extraHeaders: { 'x-request-id': 'browser-value' },
    }),
    404,
    'not_found',
    'verified',
    '可信上下文中的请求 ID 应用于业务错误',
  );
});

test('工作区列表只返回当前租户和当前主体的工作区', async () => {
  const { send } = setup();
  const result = await send('/v1/workspaces?tenantId=tenant-y&subjectId=peer', {
    extraHeaders: { 'x-tenant-id': 'tenant-y', 'x-subject-id': 'peer' },
  });
  check(
    [result.status, result.data.workspaces],
    [200, [{ id: 'x-owner', name: '甲运营' }]],
    '工作区应按可信身份筛选',
  );
  const peerResult = await send('/v1/workspaces', { context: peer });
  check(
    peerResult.data.workspaces,
    [{ id: 'x-peer', name: '甲复核' }],
    '同一租户内的主体也有自己的工作区',
  );
  const tenantResult = await send('/v1/workspaces', { context: otherTenant });
  check(
    tenantResult.data.workspaces,
    [{ id: 'y-owner', name: '乙运营' }],
    '主体 ID 相同仍应区分租户',
  );
});

test('创建会话后能在所属工作区读回该会话', async () => {
  const { send } = setup();
  const created = await send('/v1/sessions', {
    method: 'POST',
    body: {
      workspaceId: 'x-owner',
      title: '  费用复核  ',
      tenantId: 'tenant-y',
      subjectId: 'peer',
    },
  });
  const expected = { id: 's-1', workspaceId: 'x-owner', title: '费用复核', createdAt };
  check(
    [created.status, created.data.session],
    [201, expected],
    '创建会话应返回清理过的标题及公共字段',
  );
  const listed = await send('/v1/sessions?workspaceId=x-owner');
  check([listed.status, listed.data.sessions], [200, [expected]], '创建的会话应保存在选定工作区');
});

test('缺少工作区、标题空白或会话请求体损坏时返回 400', async () => {
  const { send } = setup();
  for (const options of [
    { rawBody: '{' },
    { body: { title: '标题' } },
    { body: { workspaceId: 'x-owner', title: ' ' } },
  ]) {
    failure(
      await send('/v1/sessions', { method: 'POST', ...options }),
      400,
      'invalid_request',
      owner.requestId,
      '会话输入有误',
    );
  }
  failure(
    await send('/v1/sessions'),
    400,
    'invalid_request',
    owner.requestId,
    '列表请求缺少工作区',
  );
  const listed = await send('/v1/sessions?workspaceId=x-owner');
  check(listed.data.sessions, [], '无效输入不应留下会话');
});

test('外租户、同租户其他主体和不存在的工作区统一返回 404', async () => {
  const { send } = setup();
  const peerView = await send('/v1/sessions?workspaceId=x-peer', { context: peer });
  check(peerView.status, 200, '同一工作区应能被其所有者访问');
  for (const workspaceId of ['x-peer', 'y-owner', 'missing']) {
    failure(
      await send(`/v1/sessions?workspaceId=${workspaceId}`),
      404,
      'not_found',
      owner.requestId,
      '不可见的工作区不能列会话',
    );
    failure(
      await send('/v1/sessions', { method: 'POST', body: { workspaceId, title: '标题' } }),
      404,
      'not_found',
      owner.requestId,
      '不可见的工作区不能创建会话',
    );
  }
});

test('运行只能从自己的会话创建和读回', async () => {
  const { send, session, starts, goOffline } = setup();
  const created = await session();
  const sessionId = created.data.session?.id ?? 'missing';
  const body = { sessionId, input: '  复核金额  ' };
  for (const context of [peer, otherTenant]) {
    failure(
      await send('/v1/runs', { method: 'POST', body, context }),
      404,
      'not_found',
      owner.requestId,
      '不可见的会话不能创建运行',
    );
    failure(
      await send(`/v1/runs?sessionId=${sessionId}`, { context }),
      404,
      'not_found',
      owner.requestId,
      '不可见的会话不能列运行',
    );
  }
  check(starts.length, 0, '归属拒绝后不应启动上游运行');
  failure(
    await send('/v1/runs', { method: 'POST', body: { ...body, input: ' ' } }),
    400,
    'invalid_request',
    owner.requestId,
    '运行输入不能为空',
  );
  const result = await send('/v1/runs', { method: 'POST', body });
  const expected = {
    id: 'r-1',
    sessionId,
    input: '复核金额',
    status: 'waiting_approval',
    createdAt,
    lastSeq: 1,
  };
  check([result.status, result.data.run], [201, expected], '运行 API 应保留上游返回的运行数据');
  check(
    starts,
    [{ sessionId, input: '复核金额', requestId: owner.requestId }],
    '上游应收到会话、输入和已验证的请求 ID',
  );
  goOffline();
  failure(
    await send('/v1/runs', { method: 'POST', body }),
    503,
    'upstream_unavailable',
    owner.requestId,
    '创建失败时应返回上游故障',
  );
  const listed = await send(`/v1/runs?sessionId=${sessionId}`);
  check([listed.status, listed.data.runs], [200, [expected]], '所属会话只应读回成功创建的运行');
});

test('只有能看见运行且拥有审批权限的主体才能调用上游审批', async () => {
  const { send, session, decisions } = setup();
  const { data } = await session();
  const sessionId = data.session?.id ?? 'missing';
  const { data: running } = await send('/v1/runs', {
    method: 'POST',
    body: { sessionId, input: '审批' },
  });
  const runId = running.run?.id ?? 'missing';
  const path = `/v1/runs/${runId}/approvals/tool-7`;
  const approval = { method: 'POST', body: { decision: 'reject' } };
  failure(
    await send(path, { ...approval, context: readOnly }),
    403,
    'forbidden',
    owner.requestId,
    '缺少审批权限',
  );
  for (const context of [peer, otherTenant]) {
    failure(
      await send(path, { ...approval, context }),
      404,
      'not_found',
      owner.requestId,
      '其他主体不可审批该运行',
    );
  }
  failure(
    await send('/v1/runs/missing/approvals/tool-7', approval),
    404,
    'not_found',
    owner.requestId,
    '不存在的运行不可审批',
  );
  check(decisions, [], '拒绝请求后不应调用上游审批');
  const result = await send(path, approval);
  const expected = { ...running.run, status: 'cancelled', lastSeq: 2 };
  check([result.status, result.data.run], [200, expected], '审批成功后返回上游更新的状态');
  check(
    decisions,
    [{ runId, callId: 'tool-7', decision: 'reject', subjectId: owner.subjectId }],
    '上游应收到目标审批与可信主体',
  );
  const listed = await send(`/v1/runs?sessionId=${sessionId}`);
  check(listed.data.runs, [expected], '审批后的运行状态应可读回');
});

test('上游没有确认审批时，运行状态保持不变，上游故障返回 503', async () => {
  const { send, session, decisions, goOffline, goOnline, whileDeciding } = setup();
  const { data } = await session();
  const sessionId = data.session?.id ?? 'missing';
  const { data: created } = await send('/v1/runs', {
    method: 'POST',
    body: { sessionId, input: '审批' },
  });
  const run = created.run;
  check(run?.status, 'waiting_approval', '新建的运行应在等待审批');
  const approve = (callId: string) =>
    send(`/v1/runs/${run?.id ?? 'missing'}/approvals/${callId}`, {
      method: 'POST',
      body: { decision: 'approve' },
    });
  const saved = async () => (await send(`/v1/runs?sessionId=${sessionId}`)).data.runs;

  let duringDecision: unknown;
  whileDeciding(async () => {
    duringDecision = await saved();
  });
  goOffline();
  failure(
    await approve('tool-7'),
    503,
    'upstream_unavailable',
    owner.requestId,
    '审批时上游故障，用户的决定没有送到，不能返回成功或未找到',
  );
  check(decisions.length, 1, '审批应该交给上游一次');
  check(duringDecision, [run], '上游还没有答复审批，此时读运行列表，状态不应提前改变');
  check(await saved(), [run], '审批时上游故障，之后读运行列表，状态应仍是等待审批');

  goOnline();
  check((await approve('missing')).status, 404, '上游没有识别这次工具调用');
  check(await saved(), [run], '上游没有识别工具调用，之后读运行列表，状态应仍是等待审批');

  const retried = await approve('tool-7');
  check(
    [retried.status, retried.data.run?.status],
    [200, 'running'],
    '上游恢复后，用户应该还能对同一次工具调用再提交一次决定',
  );
});

test('非法审批决定返回 400，未知工具调用返回 404', async () => {
  const { send, session, decisions } = setup();
  const { data } = await session();
  const { data: running } = await send('/v1/runs', {
    method: 'POST',
    body: { sessionId: data.session?.id, input: '审批' },
  });
  const runId = running.run?.id ?? 'missing';
  const path = `/v1/runs/${runId}/approvals/tool-7`;
  failure(
    await send(path, { method: 'POST', body: { decision: 'maybe' } }),
    400,
    'invalid_request',
    owner.requestId,
    '非法决定应由 BFF 拒绝',
  );
  check(decisions, [], '非法决定不应发送给上游');
  failure(
    await send(`/v1/runs/${runId}/approvals/missing`, {
      method: 'POST',
      body: { decision: 'approve' },
    }),
    404,
    'not_found',
    owner.requestId,
    '未知工具调用应返回未找到',
  );
});
