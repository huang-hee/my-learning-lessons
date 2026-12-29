// 类型声明管不住网络上收到的数据。node examples/cast.ts
import { validate } from '../dev/validate.ts';
import { contextSchema, type RequestContext } from '../solution/src/index.ts';

// region cast
// 另一个服务发来的 JSON：scopes 写成了一个字符串，不是数组
const text = '{"requestId":"req-1","tenantId":"acme","subjectId":"bob","scopes":"runs:readonly"}';

const context = JSON.parse(text) as RequestContext;
console.log('类型检查通过，scopes 实际是', typeof context.scopes);
console.log('有 runs:read 权限吗？', context.scopes.includes('runs:read'));
// endregion cast

// region validated
console.log('用 Schema 检查：', validate(contextSchema, JSON.parse(text)));
// endregion validated
