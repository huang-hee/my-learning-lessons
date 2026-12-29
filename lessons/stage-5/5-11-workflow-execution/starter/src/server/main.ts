// 演示用的服务端：开发服务器收到 /api 开头的请求，就交给这里的 handle。
import { createApp } from './app.ts';
import { createExecutors } from './nodes.ts';
import { createRuns } from './runs.ts';
import { sample } from './sample.ts';

const runs = createRuns({ executors: createExecutors() });
runs.publish('travel-check', JSON.stringify(sample));

export const handle = createApp(runs);
