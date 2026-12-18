import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// 复用判题工具包的 Ajv，课程本身无需安装额外依赖。
const require = createRequire(
  new URL('../../../../packages/lesson-kit/package.json', import.meta.url),
);
const { Ajv2020 } = require('ajv/dist/2020.js');

try {
  const { schema, inputs } = JSON.parse(readFileSync(0, 'utf8'));
  const validate = new Ajv2020({ strict: false, logger: false }).compile(schema);
  process.stdout.write(JSON.stringify(inputs.map((input) => validate(input))));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
