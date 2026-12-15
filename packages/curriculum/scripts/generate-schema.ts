import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildJsonSchema } from '../src/json-schema.ts';

const target = fileURLToPath(new URL('../schema/curriculum.schema.json', import.meta.url));
writeFileSync(target, `${JSON.stringify(buildJsonSchema(), null, 2)}\n`);
console.log(`已生成 ${target}`);
