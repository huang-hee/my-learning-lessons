import { ApiError } from './http/errors.ts';

/**
 * 还没实现的地方调用它。返回 501，消息里写明属于第几步、要做什么，
 * 判题输出里能直接看到下一步该写哪里。实现完对应的函数后，这个调用就不再需要了。
 */
export function todo(step: number, task: string): never {
  throw new ApiError(501, 'internal_error', `第 ${step} 步还没完成：${task}`);
}
