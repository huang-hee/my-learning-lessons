import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider, skipToken, useQuery } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';

const shown = () => screen.getByRole('status').textContent;
/** 等一会儿，让通知和渲染都完成 */
const settle = (ms = 40) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
afterEach(cleanup);

describe('会出错的写法', () => {
  test('请求回来直接 setState：01 晚到，盖住了正在看的 02', async () => {
    const answers = new Map<string, (text: string) => void>();
    const read = (id: string) => new Promise<string>((resolve) => answers.set(id, resolve));

    // #region race
    function Detail({ id }: { id: string }): ReactElement {
      const [text, setText] = useState('正在读取');
      useEffect(() => {
        void read(id).then(setText);
      }, [id]);
      return <output>{text}</output>;
    }
    // #endregion race

    const { rerender } = render(<Detail id="01" />);
    rerender(<Detail id="02" />);
    answers.get('02')!('02 的消息');
    await settle();
    answers.get('01')!('01 的消息');
    await settle();
    expect(shown()).toBe('01 的消息');
  });

  test('把读到的数据再存进 useState：缓存更新了，它还是旧的', async () => {
    const client = new QueryClient();
    client.setQueryData(['title'], '进行中');

    // #region copy
    function Title(): ReactElement {
      const { data } = useQuery({ queryKey: ['title'], queryFn: skipToken });
      const [copy] = useState(data);
      return <output>{`缓存 ${String(data)}，拷贝 ${String(copy)}`}</output>;
    }
    // #endregion copy

    render(
      <QueryClientProvider client={client}>
        <Title />
      </QueryClientProvider>,
    );
    client.setQueryData(['title'], '已归档');
    await settle();
    expect(shown()).toBe('缓存 已归档，拷贝 进行中');
  });
});

describe('后台重新读取时，组件渲染几次', () => {
  async function countRenders(useFields: () => unknown) {
    let renders = 0;
    function Reader(): ReactElement {
      useFields();
      renders += 1;
      return <output />;
    }
    const client = new QueryClient();
    client.setQueryData(['rows'], { rows: [1, 2] });
    render(
      <QueryClientProvider client={client}>
        <Reader />
      </QueryClientProvider>,
    );
    await settle();
    const before = renders;
    // 分两段等，让「开始读取」和「读取结束」各自渲染
    void client.refetchQueries({ queryKey: ['rows'] });
    await settle(5);
    await settle();
    return renders - before;
  }
  // #region tracked
  const options = {
    queryKey: ['rows'],
    // 每次都返回新对象，内容不变
    queryFn: () => new Promise((resolve) => setTimeout(() => resolve({ rows: [1, 2] }), 20)),
  };

  test('只读 data，内容没变：0 次', async () => {
    expect(await countRenders(() => useQuery(options).data)).toBe(0);
  });

  test('还读了 isFetching：2 次', async () => {
    expect(
      await countRenders(() => {
        const { data, isFetching } = useQuery(options);
        return [data, isFetching];
      }),
    ).toBe(2);
  });
  // #endregion tracked
});
