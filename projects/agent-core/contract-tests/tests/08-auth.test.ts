import { describe, expect, it } from 'vitest';
import { firstOf } from '../src/harness/events.ts';
import { runToEnd, runUntil, saveNote, scenario, useTarget } from '../src/harness/fixtures.ts';
import { KEY_A, KEY_B } from '../src/harness/target.ts';
import { expectStatus } from '../src/harness/status.ts';

const fixture = useTarget();
const spacedKeys = useTarget({ env: { API_KEYS: ' key-x , ,key-y ' } });

const ENDPOINTS: [string, string][] = [
  ['POST', '/v1/runs'],
  ['GET', '/v1/runs/run_x'],
  ['GET', '/v1/runs/run_x/events'],
  ['POST', '/v1/runs/run_x/cancel'],
  ['POST', '/v1/runs/run_x/approvals/call_x'],
  ['GET', '/v1/sessions/ses_x/messages'],
  ['GET', '/v1/notes'],
  ['GET', '/v1/notes/note_x'],
  ['GET', '/v1/unknown'],
];

describe('第 8 步 鉴权', () => {
  it.each(ENDPOINTS)(
    '%s %s 缺少密钥时返回 401 unauthorized，并带 WWW-Authenticate: Bearer',
    async (method, path) => {
      const api = fixture().api.as(null);
      const response = await api.request(
        method,
        path,
        method === 'POST' ? { body: { input: '你好' } } : {},
      );
      expectStatus(response, 401);
      expect((response.body as { error: { code: string } }).error.code).toBe('unauthorized');
      expect(response.headers.get('www-authenticate')).toMatch(/^Bearer\b/);

      if (method === 'POST' && path === '/v1/runs') {
        const malformed = await api.request(method, path, {
          rawBody: '{"input":',
          headers: { 'Content-Type': 'application/json' },
        });
        expectStatus(malformed, 401, '创建任务应在解析 JSON 前鉴权');
        expect((malformed.body as { error: { code: string } }).error.code).toBe('unauthorized');
        expect(malformed.headers.get('www-authenticate')).toMatch(/^Bearer\b/);
      }
    },
  );

  it.each([
    ['密钥不在 API_KEYS 里', 'Bearer not-a-key'],
    ['不是 Bearer 方案', `Basic ${Buffer.from('contract-key-a:').toString('base64')}`],
    // HTTP 会去掉请求头首尾的空白，「Bearer 」和「Bearer」到服务端是一样的
    ['只有方案名、没有密钥', 'Bearer'],
  ])('Authorization 不合法（%s）返回 401 unauthorized', async (_, authorization) => {
    const response = await fixture()
      .api.as(null)
      .request('GET', '/v1/runs/run_x', {
        headers: { Authorization: authorization },
      });
    expectStatus(response, 401);
    expect(response.headers.get('www-authenticate')).toMatch(/^Bearer\b/);
  });

  it('认证方案名不区分大小写：bearer 小写也能通过，密钥本身仍要正确', async () => {
    const request = (authorization: string) =>
      fixture()
        .api.as(null)
        .request('GET', '/v1/runs/run_missing', {
          headers: { Authorization: authorization },
        });
    const lower = await request('bearer contract-key-a');
    expectStatus(lower, 404, '小写的 bearer 应当通过鉴权，查询不存在的任务得到 404');
    const wrong = await request('bearer not-a-key');
    expectStatus(wrong, 401, '方案名小写、密钥错误时仍应返回 401');
  });

  it('API_KEYS 各项去掉首尾空白、忽略空项：列出的密钥都能用，没列出的仍被拒绝', async () => {
    const api = spacedKeys().api;
    for (const key of ['key-x', 'key-y']) {
      const response = await api.as(key).request('GET', '/v1/runs/run_missing');
      expectStatus(response, 404, `密钥「${key}」应当通过鉴权，查询不存在的任务得到 404`);
    }
    expectStatus(await api.as('key-z').request('GET', '/v1/runs/run_missing'), 401);
  });

  it('API_KEYS 里的每个密钥都能访问，各自是独立的调用方', async () => {
    const run = await fixture().api.as(KEY_B).createRun(scenario('default'));
    expect((await fixture().api.as(KEY_B).getRun(run.id)).id).toBe(run.id);
    await fixture().api.as(KEY_A).expectError(404, 'not_found', 'GET', `/v1/runs/${run.id}`);
  });
});

describe('第 8 步 归属：其他密钥的数据不可见', () => {
  it('其他密钥的任务：查询、事件流、取消都返回 404 not_found，任务不受影响', async () => {
    const owner = fixture().api;
    const other = owner.as(KEY_B);
    const run = await owner.createRun(scenario('tool-approval'));
    await other.expectError(404, 'not_found', 'GET', `/v1/runs/${run.id}`);
    await other.expectError(404, 'not_found', 'GET', `/v1/runs/${run.id}/events`);
    await other.expectError(404, 'not_found', 'POST', `/v1/runs/${run.id}/cancel`);
    const current = await owner.waitForRun(run.id, (value) => value.status === 'waiting_approval');
    expect(current.status, '其他密钥的取消不应生效').toBe('waiting_approval');
  });

  it('其他密钥不能确认工具调用（404 not_found），调用仍在等待确认', async () => {
    const owner = fixture().api;
    const { run, stream, events } = await runUntil(
      owner,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    stream.close();
    const callId = events.at(-1)!.data.call_id!;
    await owner
      .as(KEY_B)
      .expectError(404, 'not_found', 'POST', `/v1/runs/${run.id}/approvals/${callId}`, {
        body: { decision: 'approve' },
      });
    expect((await owner.getRun(run.id)).status).toBe('waiting_approval');
  });

  it('其他密钥的会话：查询消息、用它发起任务都返回 404 not_found', async () => {
    const owner = fixture().api;
    const { run } = await runToEnd(owner, scenario('default'));
    const other = owner.as(KEY_B);
    await other.expectError(404, 'not_found', 'GET', `/v1/sessions/${run.session_id}/messages`);
    await other.expectError(404, 'not_found', 'POST', '/v1/runs', {
      body: { input: '借用别人的会话', session_id: run.session_id },
    });
  });

  it('其他密钥的笔记：读取返回 404，不出现在自己的列表里，也不能当作 after 使用', async () => {
    const owner = fixture().api;
    const other = owner.as(KEY_B);
    const mine = await saveNote(owner, { title: '我的', content: '我的内容' });
    const theirs = await saveNote(other, { title: '别人的', content: '别人的内容' });
    await other.expectError(404, 'not_found', 'GET', `/v1/notes/${mine.noteId}`);
    expect((await other.allNotes()).map((note) => note.id)).toEqual([theirs.noteId]);
    expect((await owner.allNotes()).map((note) => note.id)).not.toContain(theirs.noteId);
    await other.expectError(400, 'invalid_cursor', 'GET', `/v1/notes?after=${mine.noteId}`);
  });

  it('不存在和属于其他密钥的响应完全相同（错误码和说明文字都一样，不暴露是否存在）', async () => {
    const owner = fixture().api;
    const { run, events } = await runToEnd(owner, scenario('tool-auto'));
    const other = owner.as(KEY_B);
    const callId = firstOf(events, 'tool.requested').data.call_id!;
    const missingRun = 'run_doesnotexist0000';
    // 说明文字里可能带上请求的 id，比较前把 id 换成同一个占位符
    const normalize = (body: { error: { code: string; message: string } }, id: string) => ({
      code: body.error.code,
      message: body.error.message.replaceAll(id, '<id>'),
    });

    const pairs: [string, string, string, unknown][] = [
      ['GET', `/v1/runs/${run.id}`, `/v1/runs/${missingRun}`, undefined],
      ['GET', `/v1/runs/${run.id}/events`, `/v1/runs/${missingRun}/events`, undefined],
      ['POST', `/v1/runs/${run.id}/cancel`, `/v1/runs/${missingRun}/cancel`, undefined],
      [
        'POST',
        `/v1/runs/${run.id}/approvals/${callId}`,
        `/v1/runs/${missingRun}/approvals/${callId}`,
        { decision: 'approve' },
      ],
    ];
    const { noteId } = await saveNote(owner, { title: '标题', content: '内容' });
    for (const [method, foreignPath, missingPath, body] of pairs) {
      const options = body === undefined ? {} : { body };
      const foreign = await other.expectError(404, 'not_found', method, foreignPath, options);
      const missing = await other.expectError(404, 'not_found', method, missingPath, options);
      expect(normalize(foreign, run.id), `${method} ${foreignPath}`).toEqual(
        normalize(missing, missingRun),
      );
    }
    for (const path of ['/v1/notes/', '/v1/notes?after=']) {
      const [status, code] = path.includes('?') ? [400, 'invalid_cursor'] : [404, 'not_found'];
      const foreign = await other.expectError(Number(status), String(code), 'GET', path + noteId);
      const missingNote = 'note_doesnotexist0000';
      const missing = await other.expectError(
        Number(status),
        String(code),
        'GET',
        path + missingNote,
      );
      expect(normalize(foreign, noteId), path).toEqual(normalize(missing, missingNote));
    }
  });
});
