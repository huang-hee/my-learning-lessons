import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { release, rollback } from './index.ts';
import { readCurrent } from './storage.ts';

const root = mkdtempSync(join(tmpdir(), 'lesson-6-6-demo-'));
const first = '1'.repeat(40);
const second = '2'.repeat(40);
const bad = '3'.repeat(40);

function showCurrent(): void {
  if (!existsSync(join(root, 'current'))) {
    console.log('当前没有已发布产物');
    return;
  }
  const policy = readCurrent(root);
  console.log(`当前为第 ${policy.version} 版，每晚 ${policy.nightlyCap} 元，待人工确认`);
}

try {
  console.log('① 两次检查、构建及发布');
  release(root, first, { version: 1, nightlyCap: 500, humanReview: true });
  showCurrent();
  release(root, second, { version: 2, nightlyCap: 650, humanReview: true });
  showCurrent();

  console.log('② 坏版本未通过检查');
  try {
    release(root, bad, { version: 3, nightlyCap: 710, humanReview: false });
    console.log('发布函数未报告检查失败');
  } catch (error) {
    console.log(`发布失败，${(error as Error).message}`);
  }
  showCurrent();

  console.log('③ 回滚到已有产物');
  rollback(root, first);
  showCurrent();
} finally {
  rmSync(root, { recursive: true, force: true });
}
