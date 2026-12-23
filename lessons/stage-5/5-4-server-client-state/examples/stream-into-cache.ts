import { QueryClient, QueryObserver } from '@tanstack/react-query';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fragments = ['每晚', '上限', ' 650 ', '元，', '已核对', '第 2 版。'];
interface Detail {
  messages: string[];
}
const detailKey = ['sessions', 'reviewer', 'detail', '01'];
const listKey = ['sessions', 'reviewer', 'list'];

function createPage() {
  // 服务端在回答结束时才保存这条消息
  const saved = ['请核对住宿上限'];
  const client = new QueryClient();
  let listReads = 0;
  const detail = new QueryObserver<Detail>(client, {
    queryKey: detailKey,
    queryFn: () => Promise.resolve({ messages: [...saved] }),
    staleTime: Infinity,
  });
  const list = new QueryObserver(client, {
    queryKey: listKey,
    queryFn: () => Promise.resolve(++listReads),
    staleTime: Infinity,
  });
  const seen: string[] = [];
  const leave = [
    detail.subscribe(({ data }) => seen.push(data?.messages[1] ?? '（没有回答）')),
    list.subscribe(() => {}),
  ];
  return { client, saved, seen, listReads: () => listReads, leave };
}

// #region per-fragment
{
  const { client, saved, seen, leave } = createPage();
  await wait(10);
  seen.length = 0;
  let text = '';
  for (const [index, fragment] of fragments.entries()) {
    text += fragment;
    client.setQueryData<Detail>(detailKey, { messages: [saved[0]!, text] });
    // 中途窗口重新获得焦点，触发一次重新读取
    if (index === 3) await client.refetchQueries({ queryKey: detailKey });
    await wait(5);
  }
  console.log('每个片段都写缓存：', [...new Set(seen)]);
  leave.forEach((stop) => stop());
}
// #endregion per-fragment

// #region terminal-only
{
  const { client, saved, seen, listReads, leave } = createPage();
  await wait(10);
  seen.length = 0;
  // 正在生成的文字放在流自己的状态里，页面把它接在消息后面显示
  let streaming = '';
  for (const [index, fragment] of fragments.entries()) {
    streaming += fragment;
    if (index === 3) await client.refetchQueries({ queryKey: detailKey });
    await wait(5);
  }
  // 收到结束事件：服务端已经保存，完整的消息写进详情，列表另外重新读
  saved.push(streaming);
  client.setQueryData<Detail>(detailKey, { messages: [...saved] });
  await client.invalidateQueries({ queryKey: listKey });
  await wait(5);
  console.log('结束时才写缓存：', [...new Set(seen)], `列表读取 ${listReads()} 次`);
  leave.forEach((stop) => stop());
}
// #endregion terminal-only
