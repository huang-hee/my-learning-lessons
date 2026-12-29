import { readdirSync, readFileSync } from 'node:fs';
import { strictParse } from '../src/index.ts';

const packageRoot = new URL('../', import.meta.url);

/** 读包里的一份文件，路径相对契约包的根目录 */
export function readText(path) {
  return readFileSync(new URL(path, packageRoot), 'utf8');
}

export function readJson(path) {
  return JSON.parse(readText(path));
}

/** 资产正文：先过 strictParse() */
export function readAsset(path) {
  const parsed = strictParse(readText(path));
  if (!parsed.ok) throw new Error(`${path}：${parsed.issues.map((i) => i.message).join('；')}`);
  return parsed.value;
}

/** 目录里的 .json 文件名，按字典序，不含扩展名 */
export function listJson(directory) {
  return readdirSync(new URL(directory, packageRoot))
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .sort();
}
