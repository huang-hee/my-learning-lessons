// pino 的 redact 遮得住什么、遮不住什么。
// 在课程目录 lessons/stage-2/2-15-observability 下运行：node examples/redact-limits.ts

import { pino } from 'pino';

const print = (label: string) => ({
  write(line: string) {
    const entry = JSON.parse(line) as Record<string, unknown>;
    for (const key of ['level', 'time', 'pid', 'hostname']) delete entry[key]; // 只看和脱敏有关的字段
    console.log(`${label} ${JSON.stringify(entry)}`);
  },
});

// region wildcard
const log = pino({ redact: ['*.apiKey', '*.authorization'] }, print('①'));
log.info({ model: { apiKey: 'sk-1' } }, '一层：遮住了');
log.info({ tool: { headers: { authorization: 'Bearer t-2' } } }, '两层：* 只代表一层，没遮住');
log.info({ apiKey: 'sk-3' }, '顶层：*.apiKey 要求前面还有一层，没遮住');
// endregion wildcard

// region message
const exact = pino({ redact: ['tool.headers.authorization'] }, print('②'));
exact.info({ tool: { headers: { authorization: 'Bearer t-4' } } }, '写全路径：遮住了');
const token = 'Bearer t-5';
exact.info(`调用工具，请求头 authorization=${token}`); // 拼进消息字符串里的，redact 管不到
// endregion message

// region remove
const removed = pino(
  { redact: { paths: ['tool.headers.authorization'], remove: true } },
  print('③'),
);
removed.info(
  { tool: { headers: { authorization: 'Bearer t-6', accept: 'json' } } },
  'remove：连字段一起去掉',
);
// endregion remove
