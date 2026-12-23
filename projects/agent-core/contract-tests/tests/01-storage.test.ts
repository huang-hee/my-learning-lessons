import { describe, expect, it } from 'vitest';
import { useTarget } from '../src/harness/fixtures.ts';

const fixture = useTarget();

describe('第 1 步 存储：查询不存在的数据', () => {
  it('查询不存在的任务返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/runs/run_missing');
  });

  it('格式不对的 id 按不存在处理，返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/runs/abc');
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/sessions/abc/messages');
  });

  it('查询不存在的会话的消息返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/sessions/ses_missing/messages');
  });

  it('读取不存在的笔记返回 404 not_found，格式不对的 id 也一样', async () => {
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/notes/note_missing');
    await fixture().api.expectError(404, 'not_found', 'GET', '/v1/notes/abc');
  });

  it('还没有笔记时，列表返回空数组，next_after 为 null', async () => {
    expect(await fixture().api.notePage()).toEqual({ notes: [], next_after: null });
  });

  it.each(['0', '101', '-1', '+5', '1.5', 'abc', ''])(
    '笔记列表的 limit 为 %j 时返回 400 invalid_request，details.fields 指出 limit',
    async (limit) => {
      const path = `/v1/notes?limit=${encodeURIComponent(limit)}`;
      const body = await fixture().api.expectError(400, 'invalid_request', 'GET', path);
      expect(body.error.details?.fields).toEqual(['limit']);
    },
  );

  it('笔记列表的 after 指向不存在的笔记时返回 400 invalid_cursor，不当成从头开始', async () => {
    await fixture().api.expectError(400, 'invalid_cursor', 'GET', '/v1/notes?after=note_missing');
  });
});
