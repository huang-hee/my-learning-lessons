import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPolicyReader } from '../solution/desktop/policy.mjs';

const directory = await mkdtemp(join(tmpdir(), 'mll-policy-probe-'));
const file = join(directory, 'policy.md');

try {
  // #region observe
  const read = createPolicyReader(file);
  await writeFile(file, '住宿每晚最高报销 650 元。');
  const valid = await read('expense-policy');
  console.log('允许文档：' + valid.document?.text);
  console.log('未知文档：' + (await read('unknown-policy')).code);
  await rm(file);
  console.log('样本缺失：' + (await read('expense-policy')).code);
  // #endregion observe
} finally {
  await rm(directory, { recursive: true, force: true });
}
