/** 用 1.0 的使用方代码，逐个检查后面的版本。node examples/evolution/check.ts */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tsc } from '../../dev/pack.ts';

const here = import.meta.dirname;
const dir = await mkdtemp(join(tmpdir(), 'mll-6.12-types-'));
for (const version of ['1.0', '1.1', '1.2-breaking', '2.0']) {
  const config = join(dir, `${version}.json`);
  await writeFile(
    config,
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        types: [],
        lib: ['es2024', 'dom'],
        module: 'nodenext',
        paths: { '@example/kb-sdk': [join(here, `sdk-${version}.d.ts`)] },
      },
      files: [join(here, 'app-1.0.ts')],
    }),
  );
  const { ok, stdout } = await tsc(['-p', config, '--pretty', 'false'], here);
  console.log(`${version}：${ok ? '通过' : '不通过'}`);
  for (const line of stdout.split('\n').filter((text) => text.includes('error TS'))) {
    console.log(`   ${line.replace(/^.*\((\d+),\d+\): error /, '第 $1 行 ')}`);
  }
}
await rm(dir, { recursive: true });
