// 用 OpenAPI 检查响应体对不对。node examples/contract-check.mjs
import {
  responseMedia,
  validateJson,
} from '../../../../packages/contracts/test/openapi-support.mjs';

// region check
// POST /v1/runs 返回 409 时，响应体该长什么样
const conflict = responseMedia('/v1/runs', 'post', '409');

const good = {
  error: {
    code: 'idempotency_conflict',
    message: '这个键已经用于另一份内容',
    requestId: 'req-1',
    retryable: false,
  },
};
const flat = { code: 'idempotency_conflict', message: '这个键已经用于另一份内容' };

console.log('放在 error 里：', validateJson(conflict, good) ?? '符合契约');
console.log('平铺在外面：', validateJson(conflict, flat));
// endregion check
