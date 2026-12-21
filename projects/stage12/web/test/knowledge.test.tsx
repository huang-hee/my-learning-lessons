// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createApi } from '../src/api';
import type { Citation, KnowledgeDocument, KnowledgePlan, Run } from '../src/api';
import { citationText } from '../src/KnowledgeSource';

const createdAt = '2026-01-01T09:41:02.000Z';
const content = '✈️：𠮷。\n\n每晚住宿上限 650 元。且需补充说明。';
const quote = '每晚住宿上限 650 元。';
const title = '制度';
const rangeStart = Array.from(content.slice(0, content.indexOf(quote))).length;
const citation: Citation = {
  sourceId: 'document',
  title,
  version: 1,
  chunkId: 'chunk',
  start: rangeStart,
  end: rangeStart + Array.from(quote).length,
  quote,
};
const version = { version: 1, chunkCount: 2, createdAt };
const question = '住宿上限是多少？';
const fullNote = `${quote}\n\n来源\n${title}（第 1 版）`;

class SocketStub extends EventTarget {
  readyState = 1;
  send() {}
  close() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function gateway({
  readOnly = false,
  empty = false,
  failFirstImport = empty,
  failFirstRollback = false,
}: {
  readOnly?: boolean;
  empty?: boolean;
  failFirstImport?: boolean;
  failFirstRollback?: boolean;
} = {}) {
  const requests: { path: string; method: string; body: unknown; key: string | null }[] = [];
  const texts = empty ? new Map<number, string>() : new Map([[1, content]]);
  let document: KnowledgeDocument | undefined = empty
    ? undefined
    : { title, sourceId: 'document', activeVersion: 1, versions: [version] };
  let failImport = failFirstImport;
  let failRollback = failFirstRollback;
  let run: Run | undefined;
  let plan: KnowledgePlan | undefined;
  const session = { id: 'session', title: '', workspaceId: 'workspace', createdAt };
  const events: unknown[] = [];
  function record(eventType: string, data: unknown = {}) {
    const seq = events.length + 1;
    events.push({
      version: 1,
      eventId: `event-${seq}`,
      seq,
      eventType,
      occurredAt: createdAt,
      requestId: 'request',
      tenantId: 'tenant',
      runId: 'run',
      data,
    });
  }

  vi.stubGlobal('WebSocket', SocketStub);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, request: RequestInit) => {
      await Promise.resolve();
      const { pathname: path, searchParams } = new URL(url, 'http://localhost');
      const method = request.method ?? 'GET';
      const body =
        typeof request.body === 'string'
          ? (JSON.parse(request.body) as {
              text: string;
              title: string;
              version: number;
              question: string;
              answerId: string;
              decision: string;
            })
          : { text: '', title: '', version: 0, question: '', answerId: '', decision: '' };
      requests.push({
        path,
        method,
        body,
        key: new Headers(request.headers).get('Idempotency-Key'),
      });
      if (path === '/v1/workspaces')
        return Response.json({ workspaces: [{ id: 'workspace', name: '运营中心' }] });
      if (path === '/v1/sessions') {
        if (method === 'POST') session.title = body.title;
        return method === 'POST'
          ? Response.json({ session }, { status: 201 })
          : Response.json({ sessions: run ? [session] : [] });
      }
      if (path === '/v1/tickets')
        return Response.json({ ticket: 'ticket', expires_at: createdAt }, { status: 201 });
      if (path === '/v1/knowledge/documents' && method === 'GET') {
        return Response.json({ documents: document ? [document] : [], canWrite: !readOnly });
      }
      if (path === '/v1/knowledge/documents' && method === 'POST') {
        if (failImport) {
          failImport = false;
          return Response.json(
            { error: { code: 'upstream_unavailable', message: '索引服务不可用', retryable: true } },
            { status: 503 },
          );
        }
        const next = texts.size + 1;
        texts.set(next, body.text);
        document = {
          title: body.title,
          sourceId: 'document',
          activeVersion: next,
          versions: [...(document?.versions ?? []), { ...version, version: next }],
        };
        return Response.json({ document }, { status: 201 });
      }
      if (path === '/v1/knowledge/documents/document') {
        const requested = Number(searchParams.get('version'));
        return Response.json({
          title,
          sourceId: 'document',
          version: requested,
          text: texts.get(requested),
        });
      }
      if (path === '/v1/knowledge/documents/document/rollback' && document) {
        if (failRollback) {
          failRollback = false;
          return Response.json(
            { error: { code: 'upstream_unavailable', message: '暂时无法回滚', retryable: true } },
            { status: 503 },
          );
        }
        document = { ...document, activeVersion: body.version };
        return Response.json({ document });
      }
      if (path === '/v1/knowledge/search') {
        if (body.question !== question) {
          return Response.json({
            question: body.question,
            answerId: null,
            status: 'refused',
            answer: '当前资料没有依据。',
            citations: [],
          });
        }
        const activeVersion = document?.activeVersion ?? 1;
        const answer = activeVersion === 1 ? quote : quote.replace('650', '700');
        return Response.json({
          question,
          answerId: 'answer',
          status: 'answered',
          answer,
          citations: [{ ...citation, version: activeVersion, quote: answer }],
        });
      }
      if (path === '/v1/knowledge/plans') {
        plan = {
          answerId: body.answerId,
          question,
          tool: 'save_note',
          arguments: { title: body.title, content: fullNote },
          citations: [citation],
        };
        return Response.json({ plan });
      }
      if (path === '/v1/runs' && method === 'POST' && plan) {
        record('run.started');
        record('tool.approval_required', {
          call_id: 'approval',
          name: 'save_note',
          arguments: plan.arguments,
        });
        run = {
          id: 'run',
          sessionId: session.id,
          input: question,
          status: 'waiting_approval',
          createdAt,
          lastSeq: events.length,
          knowledgePlan: plan,
        };
        return Response.json({ run }, { status: 201 });
      }
      if (path === '/v1/runs') return Response.json({ runs: run ? [run] : [] });
      if (path === '/v1/runs/run/events') {
        return Response.json({ events: events.slice(Number(searchParams.get('after') ?? 0)) });
      }
      if (path === '/v1/runs/run/approvals/approval' && run) {
        record('tool.approval_resolved', { call_id: 'approval', decision: body.decision });
        record('tool.completed', { call_id: 'approval' });
        record('run.completed');
        run = { ...run, status: 'completed', lastSeq: events.length };
        return Response.json({ run });
      }
      if (path === '/v1/runs/run') return Response.json({ run });
      return Response.json({}, { status: 404 });
    }),
  );
  return requests;
}

async function knowledge() {
  const user = userEvent.setup();
  render(<App initialToken="token" />);
  await user.click(
    await within(screen.getByRole('navigation', { name: '工作区导航' })).findByRole('button', {
      name: '知识库',
    }),
  );
  return user;
}

it('引用范围用 Unicode 字符计算，拒绝不匹配的版本或原文', () => {
  const source = { sourceId: citation.sourceId, title, version: 1, text: content };
  expect(citationText(source, citation)?.quote).toBe(quote);
  expect(citationText({ ...source, version: 2 }, citation)).toBeNull();
  expect(citationText(source, { ...citation, end: citation.end + 1 })).toBeNull();
});

it('读取 UTF-8 文件、保留失败的导入内容并重试，版本回滚保留新版', async () => {
  const requests = gateway({ empty: true });
  const user = await knowledge();
  await user.click(await screen.findByRole('button', { name: '导入第一份资料' }));
  const bytes = new TextEncoder().encode(content);
  const upload = new File([bytes], '制度.md', { type: 'text/markdown' });
  Object.defineProperty(upload, 'arrayBuffer', { value: () => Promise.resolve(bytes.buffer) });
  await user.upload(screen.getByLabelText('上传纯文本或 Markdown 文件'), upload);
  expect(await screen.findByText('已读取 Markdown 文件。')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '开始导入' }));
  expect((await screen.findByRole('alert')).textContent).toContain('索引服务不可用');
  expect(screen.getByLabelText<HTMLTextAreaElement>('资料正文').value).toBe(content);
  await user.click(screen.getByRole('button', { name: '重试导入' }));
  await user.click(await screen.findByRole('button', { name: '导入新版本' }));
  expect(screen.getByLabelText<HTMLInputElement>('资料标题').readOnly).toBe(true);
  await user.type(screen.getByLabelText('资料正文'), '住宿上限 700 元。');
  await user.click(screen.getByRole('button', { name: '开始导入' }));
  await user.click(await screen.findByRole('button', { name: /查看版本/ }));
  await user.click(screen.getByRole('button', { name: '回滚到 v1' }));
  await user.click(screen.getByRole('button', { name: '确认回滚' }));
  expect(await screen.findByText('已回滚到 v1')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '查看原文 v2' }));
  expect(await screen.findByText('住宿上限 700 元。')).toBeTruthy();
  const imports = requests.filter(
    ({ path, method }) => path === '/v1/knowledge/documents' && method === 'POST',
  );
  expect(imports[0]?.body).toEqual({ workspaceId: 'workspace', text: content, title });
  expect(imports[1]?.body).toEqual(imports[0]?.body);
  expect(requests.find(({ path }) => path.endsWith('/rollback'))?.body).toEqual({
    workspaceId: 'workspace',
    version: 1,
  });
});

it('只读检索显示真实拒答或可核对的引用，禁用生成计划', async () => {
  gateway({ readOnly: true });
  const user = await knowledge();
  await user.click(await screen.findByRole('button', { name: '深圳租车限额' }));
  await user.click(screen.getByRole('button', { name: '检索' }));
  expect(await screen.findByText('当前资料没有依据。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '生成笔记计划' })).toBeNull();
  const input = screen.getByRole('textbox', { name: '查询问题' });
  await user.clear(input);
  await user.type(input, question);
  await user.click(screen.getByRole('button', { name: '检索' }));
  expect(
    (await screen.findByRole<HTMLButtonElement>('button', { name: '生成笔记计划' })).disabled,
  ).toBe(true);
  expect(screen.getByText('650 元 / 晚')).toBeTruthy();
  expect(screen.getByText(quote)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '查看原文' }));
  const original = await screen.findByRole('region', { name: '引用原文' });
  expect(await within(original).findByRole('mark')).toHaveProperty('textContent', quote);
});

it('导入重试和回滚成功后需要重新检索，回滚失败保留答案和引用', async () => {
  gateway({ failFirstImport: true, failFirstRollback: true });
  const user = await knowledge();
  await user.type(await screen.findByRole('textbox', { name: '查询问题' }), question);
  await user.click(screen.getByRole('button', { name: '检索' }));
  expect(await screen.findByText('650 元 / 晚')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '资料与版本' }));
  await user.click(await screen.findByRole('button', { name: '导入新版本' }));
  await user.type(screen.getByLabelText('资料正文'), content.replace('650', '700'));
  await user.click(screen.getByRole('button', { name: '开始导入' }));
  await user.click(await screen.findByRole('button', { name: '重试导入' }));
  await user.click(await screen.findByRole('button', { name: '问资料' }));
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '查询问题' }).value).toBe(question);
  expect(screen.queryByRole('region', { name: '回答' })).toBeNull();

  await user.click(screen.getByRole('button', { name: '检索' }));
  expect(await screen.findByText('700 元 / 晚')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '查看原文' }));
  expect(await screen.findByRole('mark')).toHaveProperty(
    'textContent',
    quote.replace('650', '700'),
  );
  await user.click(screen.getByRole('button', { name: '资料与版本' }));
  await user.click(await screen.findByRole('button', { name: /查看版本/ }));
  await user.click(screen.getByRole('button', { name: '回滚到 v1' }));
  await user.click(screen.getByRole('button', { name: '确认回滚' }));
  expect(await screen.findByText('暂时无法回滚')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '问资料' }));
  expect(screen.getByText('700 元 / 晚')).toBeTruthy();
  expect(await screen.findByRole('mark')).toHaveProperty(
    'textContent',
    quote.replace('650', '700'),
  );
  expect(screen.getByRole('button', { name: '生成笔记计划' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: '资料与版本' }));
  await user.click(screen.getByRole('button', { name: '确认回滚' }));
  expect(await screen.findByText('已回滚到 v1')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '问资料' }));
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '查询问题' }).value).toBe(question);
  expect(screen.queryByRole('region', { name: '回答' })).toBeNull();
  expect(screen.queryByRole('region', { name: '引用原文' })).toBeNull();
  expect(screen.queryByRole('button', { name: '生成笔记计划' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '检索' }));
  expect(await screen.findByText('650 元 / 晚')).toBeTruthy();
});

it('编辑标题从同一回答重建计划，提交时沿用会话运行与审批协议', async () => {
  const requests = gateway();
  const user = await knowledge();
  await user.type(await screen.findByRole('textbox', { name: '查询问题' }), question);
  await user.click(screen.getByRole('button', { name: '检索' }));
  await user.click(await screen.findByRole('button', { name: '生成笔记计划' }));
  await user.click(await screen.findByRole('button', { name: '编辑标题' }));
  const input = screen.getByLabelText('笔记标题');
  await user.clear(input);
  await user.type(input, '新版笔记标题');
  await user.click(screen.getByRole('button', { name: '预览计划' }));
  expect(await screen.findByRole('heading', { name: '新版笔记标题' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '提交审批' }));
  const note = await screen.findByRole('region', { name: '笔记参数' });
  const openCitation = within(note).getByRole('button', { name: '查看引用原文' });
  const sources = within(note).getByRole('list', { name: '笔记引用' });
  const actions = within(note).getByRole('group', { name: '运行操作' });
  expect(sources.nextElementSibling).toBe(openCitation);
  expect(openCitation.nextElementSibling).toBe(actions);
  expect(
    within(actions)
      .getAllByRole('button')
      .map(({ textContent }) => textContent),
  ).toEqual(['批准保存笔记', '拒绝保存', '取消运行']);
  expect(screen.getAllByRole('button', { name: '查看引用原文' })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: '取消运行' })).toHaveLength(1);
  const details = within(note).getByText('查看完整写入内容');
  await user.click(details);
  expect(details.closest('details')?.open).toBe(true);
  expect(details.nextElementSibling?.textContent).toBe(fullNote);
  await user.click(openCitation);
  expect(await screen.findByRole('mark')).toHaveProperty('textContent', quote);
  await user.click(screen.getByRole('button', { name: '返回审批' }));
  expect(await screen.findByRole('button', { name: '批准保存笔记' })).toBeTruthy();

  const submitted = requests.find(({ path, method }) => path === '/v1/runs' && method === 'POST');
  const createdSession = requests.find(
    ({ path, method }) => path === '/v1/sessions' && method === 'POST',
  );
  expect(createdSession?.body).toEqual({ workspaceId: 'workspace', title: '新版笔记标题' });
  expect(submitted?.body).toEqual({
    sessionId: 'session',
    knowledge: { answerId: 'answer', title: '新版笔记标题' },
  });
  expect(submitted?.key).toBeTruthy();
  expect(requests.filter(({ path }) => path === '/v1/knowledge/plans')).toHaveLength(2);
  expect(requests.some(({ path }) => path.includes('/approvals/'))).toBe(false);
  await user.click(screen.getByRole('button', { name: '批准保存笔记' }));
  expect(requests.find(({ path }) => path === '/v1/runs/run/approvals/approval')?.body).toEqual({
    decision: 'approve',
  });
  await user.click(
    within(screen.getByRole('navigation', { name: '工作区导航' })).getByRole('button', {
      name: '会话与运行',
    }),
  );
  expect(await screen.findByRole('heading', { name: '新版笔记标题' })).toBeTruthy();
});

it('知识运行遇到未知提交结果，用同一个键和请求体重试', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('network'))
    .mockResolvedValueOnce(Response.json({ run: { id: 'run' } }));
  await createApi('token', fetcher).createRun(
    'session',
    { answerId: 'answer', title },
    'repeat-key',
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  const calls = fetcher.mock.calls.map(([path, init]) => [
    path,
    init?.body,
    new Headers(init?.headers).get('Idempotency-Key'),
  ]);
  expect(calls[0]).toEqual(calls[1]);
});
