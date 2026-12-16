// 单元测试：只测服务层的业务规则。存储换成内存版，时钟和编号换成测试自己控制的，不碰网络和数据库。
import { expect, test } from 'vitest';
import { createMemoryStore } from '../src/memory-store.ts';
import { createSessionService } from '../src/session-service.ts';

// region setup
/** 服务接上内存版存储；时钟每被调用一次往后走 1 秒，编号按顺序发，结果每次都一样 */
function setup(options: { messageQuota?: number } = {}) {
  let ticks = 0;
  let ids = 0;
  return createSessionService({
    store: createMemoryStore(),
    now: () => new Date(Date.UTC(2030, 0, 1) + 1000 * ticks++),
    newId: (prefix) => `${prefix}_${String(++ids).padStart(4, '0')}`,
    ...options,
  });
}
// endregion setup

// region example
test('新建会话时去掉标题首尾的空白', async () => {
  const service = setup();
  const session = await service.create('alice', '  周报  ');
  expect(session.title).toBe('周报');
});
// endregion example

// 第 1 步：把下面两个占位改成真正的测试
test.todo('一页一页往后翻，每个会话恰好出现一次，从新到旧');
test.todo('别人的会话：读不到、列不出消息、也写不进去，和不存在一样报 not_found');
