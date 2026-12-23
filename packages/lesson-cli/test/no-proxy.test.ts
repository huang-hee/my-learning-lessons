import { describe, expect, it } from 'vitest';
import { withLocalNoProxy } from '../src/no-proxy.ts';

const LOCAL = '127.0.0.1,localhost,::1';

describe('连本机地址不走代理', () => {
  it('没有设置过时补上本机地址，代理变量留着', () => {
    expect(withLocalNoProxy({ HTTPS_PROXY: 'http://127.0.0.1:7890' })).toEqual({
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: LOCAL,
      no_proxy: LOCAL,
    });
  });

  it('保留使用者写的，不重复', () => {
    const { NO_PROXY, no_proxy } = withLocalNoProxy({ no_proxy: 'localhost, .corp.example' });
    expect(NO_PROXY).toBe('localhost,.corp.example,127.0.0.1,::1');
    expect(no_proxy).toBe(NO_PROXY);
  });

  it('已经写了 * 时不改', () => {
    expect(withLocalNoProxy({ NO_PROXY: '*' })['NO_PROXY']).toBe('*');
  });
});
