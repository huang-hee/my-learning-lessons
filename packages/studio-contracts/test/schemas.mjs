import { readdirSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { listJson, readJson } from './support.mjs';

export const OPENAPI_BASE = 'https://my-learning-lessons.local/studio-contracts/openapi/';

const ajv = addFormats(new Ajv2020({ allErrors: true, strictTypes: false }));
for (const name of readdirSync(new URL('../schemas/', import.meta.url))) {
  if (name.endsWith('.schema.json')) ajv.addSchema(readJson(`schemas/${name}`));
}

// 智能体运行时的接口引用 Agent Core 规格的数据结构。它们的 $id 是文件名，换成在仓库里的位置才引用得到
const AGENT_CORE = '../../projects/agent-core/spec/schemas/';
for (const name of readdirSync(new URL(`../${AGENT_CORE}`, import.meta.url))) {
  const $id = new URL(`../${AGENT_CORE}${name}`, OPENAPI_BASE).href;
  ajv.addSchema({ ...readJson(`${AGENT_CORE}${name}`), $id });
}

for (const name of listJson('openapi/')) {
  const { schemas } = readJson(`openapi/${name}.json`).components;
  ajv.addSchema({ $id: `${OPENAPI_BASE}${name}.json`, $defs: schemas });
}

/** 编译包里的一份 Schema，返回「值 → 错误列表」 */
export function schemaValidator(path) {
  const validate = ajv.compile(readJson(path));
  return (value) => (validate(value) ? [] : validate.errors);
}

/** 按绝对地址取一份契约 Schema 或其中的一段，没有就是 undefined。openapi/ 里的在 #/$defs/ 下 */
export function findSchema(uri) {
  return ajv.getSchema(uri);
}
