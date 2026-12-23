import { setTimeout as sleep } from 'node:timers/promises';
import { unknownFields, type Tool } from './types.ts';

export const slowTask: Tool = {
  name: 'slow_task',
  description: '等待指定的秒数后完成，用来演示耗时工具的取消和超时',
  parameters: {
    description: '等待指定秒数后完成，自动执行，可被取消，受 TOOL_TIMEOUT_MS 限制',
    type: 'object',
    required: ['seconds'],
    properties: { seconds: { type: 'integer', minimum: 1, maximum: 60 } },
    additionalProperties: false,
  },
  needsApproval: false,

  validate(args) {
    const invalid = unknownFields(args, ['seconds']);
    const { seconds } = args;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
      invalid.push('seconds');
    }
    return invalid;
  },

  async execute(args, { signal }) {
    // 把 signal 交给 sleep：取消或超时时立即结束等待，而不是睡满再检查
    await sleep(Number(args.seconds) * 1000, undefined, { signal });
    return { result: { done: true } };
  },
};
