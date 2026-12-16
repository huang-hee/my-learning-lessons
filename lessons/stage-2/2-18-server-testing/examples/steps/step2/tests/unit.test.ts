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

// region pagination
test('一页一页往后翻，每个会话恰好出现一次，从新到旧', async () => {
  const service = setup();
  const created: string[] = [];
  for (let i = 1; i <= 5; i += 1) created.push((await service.create('alice', `会话 ${i}`)).id);

  const seen: string[] = [];
  let before: string | undefined;
  do {
    const page = await service.list('alice', {
      limit: 2,
      ...(before === undefined ? {} : { before }),
    });
    seen.push(...page.sessions.map((session) => session.id));
    before = page.nextCursor ?? undefined;
  } while (before !== undefined);

  expect(seen).toEqual(created.toReversed());
});
// endregion pagination

// region ownership
test('别人的会话：读不到、列不出消息、也写不进去，和不存在一样报 not_found', async () => {
  const service = setup();
  const session = await service.create('alice', '私事');
  const notFound = { code: 'not_found' };
  await expect(service.get('bob', session.id)).rejects.toMatchObject(notFound);
  await expect(service.listMessages('bob', session.id)).rejects.toMatchObject(notFound);
  await expect(
    service.addMessage('bob', session.id, { role: 'user', content: '你好' }),
  ).rejects.toMatchObject(notFound);
});
// endregion ownership

// region rules
test('标题去掉空白后是空的、或者超过 60 个字，都拒绝', async () => {
  const service = setup();
  await expect(service.create('alice', '   ')).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(service.create('alice', '字'.repeat(61))).rejects.toMatchObject({
    code: 'invalid_request',
  });
  await expect(service.create('alice', '字'.repeat(60))).resolves.toMatchObject({
    title: '字'.repeat(60),
  });
});

test('额度用完时拒绝写入，已经写下的消息不受影响', async () => {
  const service = setup({ messageQuota: 1 });
  const session = await service.create('alice', '额度');
  await service.addMessage('alice', session.id, { role: 'user', content: '第一条' });
  await expect(
    service.addMessage('alice', session.id, { role: 'user', content: '第二条' }),
  ).rejects.toMatchObject({ code: 'quota_exceeded' });
  const messages = await service.listMessages('alice', session.id);
  expect(messages.map((message) => message.content)).toEqual(['第一条']);
});
// endregion rules
