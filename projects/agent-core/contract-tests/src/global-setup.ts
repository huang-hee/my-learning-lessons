import { startMockLlm } from '@mll/mock-llm';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mockLlmBaseUrl: string;
  }
}

/** 模拟模型服务在测试主进程里启动，所有被测实例共用；它无状态，并发请求互不影响。 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const mock = await startMockLlm();
  project.provide('mockLlmBaseUrl', mock.baseUrl);
  return () => mock.close();
}
