import { describe, it } from 'vitest';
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
});
