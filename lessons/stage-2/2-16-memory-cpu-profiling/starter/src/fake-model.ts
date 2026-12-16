// 假模型：把一段固定的回答分成很多段吐出来。这个文件是现成的，练习里不用改。
import { setTimeout as sleep } from 'node:timers/promises';
import type { ModelSettings } from './settings.ts';

export type ChatModel = (prompt: string, settings: () => ModelSettings) => AsyncIterable<string>;

export interface FakeModelOptions {
  /** 每段之间等多久，毫秒；0 表示不等 */
  chunkMs?: number;
  /** 一共吐多少段 */
  chunks?: number;
  /** 吐到第几段时抛错；不给就不出错 */
  failAt?: number;
}

export function createFakeModel({
  chunkMs = 0,
  chunks = 40,
  failAt,
}: FakeModelOptions = {}): ChatModel {
  return async function* (prompt, settings) {
    for (let i = 0; i < chunks; i += 1) {
      if (i === failAt) throw new Error('模型服务断开了连接');
      if (chunkMs > 0) await sleep(chunkMs);
      const { temperature } = settings();
      const line = `第 ${i + 1} 段回答，温度 ${temperature}，回应「${prompt.slice(0, 12)}」。`;
      yield Array.from({ length: 12 }, () => line).join('');
    }
  };
}
