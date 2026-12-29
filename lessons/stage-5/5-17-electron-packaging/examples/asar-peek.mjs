import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 归档器是 Packager 自己的依赖，借来用
const require = createRequire(createRequire(import.meta.url).resolve('@electron/packager'));
const { createPackage, extractFile, listPackage } = require('@electron/asar');

const directory = await mkdtemp(join(tmpdir(), 'mll-5-17-asar-'));
try {
  const stage = join(directory, 'stage');
  const archive = join(directory, 'app.asar');
  await mkdir(join(stage, 'desktop'), { recursive: true });
  await writeFile(join(stage, 'package.json'), '{ "main": "desktop/main.mjs" }');
  await writeFile(join(stage, 'desktop/main.mjs'), "const TOKEN = 'demo-not-a-real-token';\n");
  await createPackage(stage, archive);

  // #region peek
  console.log('归档里有：', listPackage(archive, { isPack: false }).join('  '));
  const file = join('desktop', 'main.mjs');
  console.log('直接读出来：', extractFile(archive, file).toString().trim());
  // #endregion peek
} finally {
  await rm(directory, { recursive: true, force: true });
}
