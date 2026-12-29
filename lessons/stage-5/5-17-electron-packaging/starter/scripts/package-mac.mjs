import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { buildApp, findElectronZip } from './build-app.mjs';

const electronZipDir = await findElectronZip().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
// 不用系统临时目录：应用放在那里时，用 open 打开链接会找不到它
const output = join(import.meta.dirname, '../build');
await rm(output, { recursive: true, force: true });
await mkdir(output);
const { app, archive } = await buildApp({
  output,
  electronZipDir,
  // 没有真的更新源，点「检查更新」会提示连不上。完整流程用 release:lab
  updates: { feed: 'http://127.0.0.1:9/latest.json', publicKey: '' },
});

const contents = join(app, 'Contents');
console.log(`应用 ${app}\nZIP  ${archive}\n`);
for (const [label, path] of [
  ['整个应用', app],
  ['Electron Framework', join(contents, 'Frameworks/Electron Framework.framework')],
  ['其余框架和辅助程序', join(contents, 'Frameworks')],
  ['app.asar', join(contents, 'Resources/app.asar')],
  ['ZIP', archive],
]) {
  let bytes = await sizeOf(path);
  if (label.startsWith('其余')) {
    bytes -= await sizeOf(join(path, 'Electron Framework.framework'));
  }
  console.log(`${label}：${readable(bytes)}`);
}

async function sizeOf(path) {
  const info = await stat(path);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}

function readable(bytes) {
  return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e3).toFixed(1)} KB`;
}
