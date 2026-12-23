import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

let title = '';
function Title(): ReactElement {
  const { data, isError } = useQuery({
    queryKey: ['title'],
    queryFn: () => (title ? Promise.resolve(title) : Promise.reject(new Error('读取失败'))),
    staleTime: Infinity,
  });
  return <h1>{isError ? '没有读到' : (data ?? '正在读取')}</h1>;
}

const show = (client: QueryClient) =>
  render(
    <QueryClientProvider client={client}>
      <Title />
    </QueryClientProvider>,
  );
afterEach(cleanup);

// #region shared
describe('几个用例共用一个 QueryClient', () => {
  const client = new QueryClient();
  test('第一个用例读到「甲」', async () => {
    title = '甲';
    show(client);
    await screen.findByText('甲');
  });
  test('第二个用例的接口返回「乙」，页面上却还是「甲」', () => {
    title = '乙';
    show(client);
    expect(screen.getByRole('heading').textContent).toBe('甲');
  });
});
// #endregion shared

// #region isolated
describe('每个用例新建一个，并关掉重试', () => {
  const createClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  test('读到自己的数据', async () => {
    title = '乙';
    show(createClient());
    await screen.findByText('乙');
  });
  test('失败立即显示，不用等 1、2、4 秒的重试', async () => {
    title = '';
    show(createClient());
    await screen.findByText('没有读到');
  });
});
// #endregion isolated
