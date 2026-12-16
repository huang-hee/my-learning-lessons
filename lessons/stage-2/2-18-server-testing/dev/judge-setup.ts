// 出自 1.13 的 judge-setup.ts，原样带过来。
import { afterEach, expect } from 'vitest';

// 记下每个测试调用了几次 expect：一次都没有的测试在任何实现上都会通过，判题说明里要指出来
afterEach((context) => {
  (context.task.meta as Record<string, unknown>)['assertionCalls'] =
    expect.getState().assertionCalls;
});
