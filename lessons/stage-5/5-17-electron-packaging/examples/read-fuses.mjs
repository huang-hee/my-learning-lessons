import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const [app] = process.argv.slice(2);
if (!app) {
  console.error('用法：node read-fuses.mjs <TravelPolicyDesk.app 的路径>');
  process.exit(1);
}
const framework = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
const binary = await readFile(join(app, framework));

// #region fuses
/** 开关写在这串固定文字后面：一个字节是版本，一个字节是个数，再往后每个开关一个字节 */
const marker = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const start = binary.indexOf(marker) + marker.length + 2;

for (const [index, name] of [
  [0, 'RunAsNode'],
  [2, 'EnableNodeOptionsEnvironmentVariable'],
  [3, 'EnableNodeCliInspectArguments'],
  [4, 'EnableEmbeddedAsarIntegrityValidation'],
  [5, 'OnlyLoadAppFromAsar'],
]) {
  console.log(binary[start + index] === '1'.charCodeAt(0) ? '开' : '关', name);
}
// #endregion fuses
