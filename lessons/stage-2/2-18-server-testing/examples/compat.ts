// 向后兼容的判断：接口改了以后，按旧规格写的客户端还能不能用。
// 响应看「新服务给的，旧客户端认不认」；请求看「旧客户端发的，新服务收不收」。
// 在课程目录 lessons/stage-2/2-18-server-testing 下运行：node examples/compat.ts
import { Ajv2020 } from 'ajv/dist/2020.js';

const ajv = new Ajv2020({ allErrors: true });

// region old-spec
/**
 * 旧客户端眼里的消息：认识这几个字段、知道它们的类型和取值，不认识的字段忽略（不写 additionalProperties: false）。
 * 前端解析响应时本来就是这样：只读自己要的字段
 */
const oldClientMessage = ajv.compile({
  type: 'object',
  required: ['id', 'role', 'content', 'created_at'],
  properties: {
    id: { type: 'string' },
    role: { enum: ['user', 'assistant'] },
    content: { type: 'string' },
    created_at: { type: 'string' },
  },
});

/** 旧客户端会发出的写消息请求 */
const oldClientRequests = [
  { role: 'user', content: '你好' },
  { role: 'assistant', content: '导入的历史回复' },
];
// endregion old-spec

// region changes
const message = {
  id: 'msg_1',
  role: 'user',
  content: '你好',
  created_at: '2030-01-02T03:04:05.678Z',
};
const withoutCreatedAt = { id: message.id, role: message.role, content: message.content };

/** 响应的改动：新服务会给出的样子 */
const responseChanges: [string, unknown][] = [
  ['加一个字段 tokens', { ...message, tokens: 3 }],
  ['删掉 created_at', withoutCreatedAt],
  ['created_at 改成数字（毫秒时间戳）', { ...message, created_at: 1893553445678 }],
  ['role 多了一个取值 tool（放宽枚举）', { ...message, role: 'tool' }],
];

/** 请求的改动：新服务按新的规格校验请求 */
const request = (roles: string[], { required = [] as string[] } = {}) => ({
  type: 'object',
  required: ['role', 'content', ...required],
  properties: { role: { enum: roles }, content: { type: 'string' }, client_id: { type: 'string' } },
});
const requestChanges: [string, object][] = [
  ['加一个可选字段 client_id', request(['user', 'assistant'])],
  ['加一个必填字段 client_id', request(['user', 'assistant'], { required: ['client_id'] })],
  ['role 不再接受 assistant（收窄枚举）', request(['user'])],
  [
    'role 多接受一个 tool（放宽枚举；前提是响应里不会出现 tool）',
    request(['user', 'assistant', 'tool']),
  ],
];
// endregion changes

// region judge
console.log('① 响应的改动：旧客户端还认不认新服务给的消息');
for (const [change, body] of responseChanges) {
  const ok = oldClientMessage(body);
  console.log(
    `   ${ok ? '✓ 兼容  ' : '✗ 不兼容'} ${change}${ok ? '' : `：${ajv.errorsText(oldClientMessage.errors)}`}`,
  );
}

console.log('② 请求的改动：新服务还收不收旧客户端发的请求');
for (const [change, schema] of requestChanges) {
  const validate = ajv.compile(schema);
  const rejected = oldClientRequests.filter((request) => !validate(request));
  console.log(
    `   ${rejected.length === 0 ? '✓ 兼容  ' : '✗ 不兼容'} ${change}${rejected.length === 0 ? '' : `：拒绝了 ${JSON.stringify(rejected[0])}`}`,
  );
}
// endregion judge
