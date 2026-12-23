import { UnknownResultError } from '../solution/src/session-api.ts';

// 一个「发表评论」的数据源：第一次执行成功，但是响应丢了
function createServer() {
  const comments: string[] = [];
  const seen = new Set<string>();
  let calls = 0;
  return {
    comments,
    post(text: string, key?: string): Promise<void> {
      calls += 1;
      if (key === undefined || !seen.has(key)) comments.push(text);
      if (key !== undefined) seen.add(key);
      return calls === 1
        ? Promise.reject(new UnknownResultError('等待响应超时'))
        : Promise.resolve();
    },
  };
}

// #region demonstration
{
  const server = createServer();
  await server.post('同意报销').catch(() => {});
  // 页面撤销了评论，提示「发表失败」，用户又点了一次
  await server.post('同意报销');
  console.log('当成失败，让用户重做：', server.comments);
}
{
  const server = createServer();
  await server.post('同意报销').catch(() => {});
  // 重新读一遍再决定
  if (!server.comments.includes('同意报销')) await server.post('同意报销');
  console.log('先重新读取再决定：', server.comments);
}
{
  const server = createServer();
  const key = crypto.randomUUID();
  await server.post('同意报销', key).catch(() => server.post('同意报销', key));
  console.log('用同一个幂等键重试：', server.comments);
}
// #endregion demonstration
