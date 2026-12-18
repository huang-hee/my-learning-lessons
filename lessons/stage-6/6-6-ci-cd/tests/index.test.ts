import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import { artifactPath, readCurrent } from '../solution/src/storage.ts';
import type { Policy } from '../solution/src/storage.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution/', import.meta.url));
const { checkPolicy, release, rollback } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Module;

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);
const c = 'c'.repeat(40);
const first: Policy = { version: 1, nightlyCap: 500, humanReview: true };
const second: Policy = { version: 2, nightlyCap: 650, humanReview: true };
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lesson-6-6-test-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function describeValue(value: unknown): string {
  return inspect(value, { customInspect: false, breakLength: Infinity })
    .replaceAll('\n', ' ')
    .slice(0, 400);
}

function fail(hint: string, expected: string, actual: string, cause?: unknown): never {
  throw new Error(`${hint}\n期望：${expected}\n实际：${actual}`, { cause });
}

function check(actual: unknown, expected: unknown, hint: string, cause?: unknown): void {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(hint, describeValue(expected), describeValue(actual), cause);
  }
}

async function attempt<T>(
  hint: string,
  expected: string,
  run: () => T,
  actual = '操作提前报错',
): Promise<Awaited<T>> {
  try {
    return await run();
  } catch (error) {
    fail(hint, expected, actual, error);
  }
}

async function reject(hint: string, run: () => unknown): Promise<{ cause: unknown }> {
  try {
    await run();
  } catch (cause) {
    return { cause };
  }
  fail(hint, '拒绝该输入并抛错', '函数没有抛错');
}

async function publish(commit: string, policy: unknown, hint: string): Promise<void> {
  await attempt(hint, '发布有效制度并完成入口切换', () => release(root, commit, policy));
}

async function checkCurrent(
  commit: string,
  policy: Policy,
  hint: string,
  cause?: unknown,
): Promise<void> {
  const pointer = await attempt(
    hint,
    `current 指向 ${commit}`,
    () => readFileSync(join(root, 'current'), 'utf8').trim(),
    '无法读取 current',
  );
  if (pointer !== commit) {
    fail(hint, `current 指向 ${commit}`, `current 中读到 ${describeValue(pointer)}`, cause);
  }
  const artifact = await attempt(
    hint,
    'current 指向的归档可读',
    () => readCurrent(root),
    '无法读取 current 指向的制度',
  );
  check(artifact, { ...policy, commit }, hint);
}

async function openCurrent(hint: string): Promise<number> {
  return attempt(
    hint,
    '能打开切换前的 current',
    () => openSync(join(root, 'current'), 'r'),
    '无法打开切换前的 current',
  );
}

function stampArchive(file: string): void {
  utimesSync(file, 1000, 1000);
}

function archiveState(file: string): { bytes: Buffer; mtime: number } {
  return { bytes: readFileSync(file), mtime: statSync(file).mtimeMs };
}

test('拒绝形状错误、版本或上限不合法的输入', async () => {
  for (const bad of [
    null,
    [],
    '政策',
    { ...first, version: '1' },
    { ...first, version: 0 },
    { ...first, version: 1.5 },
    { ...first, version: Number.MAX_SAFE_INTEGER + 1 },
    { ...first, nightlyCap: '500' },
    { ...first, nightlyCap: 650.5 },
    { ...first, nightlyCap: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    await reject(`检查输入 ${describeValue(bad)}，版本与上限都必须是正的安全整数`, () =>
      checkPolicy(bad),
    );
  }
});

test('保留人工确认并返回允许发布的字段', async () => {
  for (const bad of [
    { version: 1, nightlyCap: 500 },
    ...[false, 'false', 1].map((humanReview) => ({ ...first, humanReview })),
  ]) {
    await reject(`检查输入 ${describeValue(bad)}，人工确认必须是布尔值 true`, () =>
      checkPolicy(bad),
    );
  }
  const result = await attempt('检查合格制度', '返回可公开的三项字段', () =>
    checkPolicy({ ...first, internalNote: '不公开' }),
  );
  if (!isDeepStrictEqual(result, first, { skipPrototype: true })) {
    fail('保留人工确认，只返回可公开的三项字段', describeValue(first), describeValue(result));
  }
});

test('为两个提交生成独立产物并切换到第二个提交', async () => {
  await publish(a, { ...first, internalNote: '不公开' }, '先发布第 1 版');
  await checkCurrent(a, first, '发布后从 current 读取第 1 版');
  const opened = await openCurrent('发布第 2 版前，让一个读者先打开 current');
  try {
    await publish(b, second, '再发布第 2 版');
    await checkCurrent(b, second, '新读者从 current 读取第 2 版');
    check(
      readFileSync(opened, 'utf8').trim(),
      a,
      '先打开 current 的读者应继续读到旧提交，用完整文件原子替换入口',
    );
  } finally {
    closeSync(opened);
  }
  const archived = await attempt(
    '发布第 2 版后检查第 1 版归档',
    '第 1 版归档仍可读',
    () => JSON.parse(readFileSync(artifactPath(root, a), 'utf8')) as unknown,
    '无法读取或解析第 1 版归档',
  );
  check(archived, { ...first, commit: a }, '第 1 版归档应保留原提交和制度内容');
});

test('检查失败时保留可用版本且不生成坏版产物', async () => {
  await publish(a, first, '先发布可用的第 1 版');
  await checkCurrent(a, first, '发布坏版前确认第 1 版可读');
  const { cause } = await reject('发布取消了人工确认的第 2 版时先检查制度', () =>
    release(root, b, { ...second, humanReview: false }),
  );
  await checkCurrent(a, first, '制度检查失败后保留第 1 版', cause);
  check(readdirSync(join(root, 'releases')), [a], '坏版检查失败时不生成新归档', cause);
});

test('构建失败时当前入口仍能读到旧版', async () => {
  await publish(a, first, '先发布可用的第 1 版');
  await checkCurrent(a, first, '构建新产物前确认第 1 版可读');
  writeFileSync(join(root, 'releases', b), '文件占用了新版本目录的位置');
  const { cause } = await reject('候选目录被文件占用时，发布应报错', () =>
    release(root, b, second),
  );
  await checkCurrent(a, first, '构建失败后 current 必须保留第 1 版，归档完整后再切换', cause);
});

test('重复处理同一提交保留已经归档的产物', async () => {
  await publish(a, first, '先发布第 1 版获取原始归档');
  await checkCurrent(a, first, '确认已归档的第 1 版可读');
  const original = artifactPath(root, a);
  stampArchive(original);
  const before = archiveState(original);

  await publish(b, second, '发布第 2 版以改变当前入口');
  await checkCurrent(b, second, '重试前入口应位于第 2 版');
  await publish(a, { ...first, internalNote: '不公开' }, '用相同的公开内容重试第 1 版提交');
  await checkCurrent(a, first, '同内容重试时应切回已归档的第 1 版');
  const retried = await attempt(
    '重试第 1 版后检查归档',
    '原归档仍可读',
    () => archiveState(original),
    '无法读取原归档',
  );
  check(retried, before, '同内容重试时保留归档的字节与修改时间');

  const { cause } = await reject('同一个提交 ID 对应不同内容时应拒绝发布', () =>
    release(root, a, second),
  );
  await checkCurrent(a, first, '内容冲突后仍能读取原有产物', cause);
  check(archiveState(original), before, '内容冲突时保留归档的字节与修改时间', cause);
});

test('回滚切回原归档产物且不改写历史', async () => {
  await publish(a, first, '先归档回滚目标第 1 版');
  await checkCurrent(a, first, '确认已归档的第 1 版可读');
  await publish(b, second, '再发布当前使用的第 2 版');
  await checkCurrent(b, second, '回滚前确认第 2 版可读');
  const originals = [artifactPath(root, a), artifactPath(root, b)];
  for (const file of originals) stampArchive(file);
  const before = originals.map(archiveState);
  const opened = await openCurrent('回滚前，让一个读者先打开指向第 2 版的 current');
  try {
    await attempt('回滚到已归档的第 1 版', '成功切换入口', () => rollback(root, a));
    await checkCurrent(a, first, '回滚后新读者应读到第 1 版');
    check(
      readFileSync(opened, 'utf8').trim(),
      b,
      '回滚也要原子替换入口，已打开的读者应继续读到第 2 版',
    );
  } finally {
    closeSync(opened);
  }
  const after = await attempt(
    '检查回滚后的归档',
    '两个归档都仍可读',
    () => originals.map(archiveState),
    '无法读取回滚前已经存在的归档',
  );
  check(after, before, '回滚应保留两份归档的字节与修改时间');
});

test('回滚目标缺失或损坏时保留当前产物', async () => {
  await publish(b, second, '准备当前使用的第 2 版，此时没有第 1 版');
  await checkCurrent(b, second, '回滚前确认第 2 版可读');
  const missing = await reject('回滚目标缺失时应拒绝切换', () => rollback(root, a));
  await checkCurrent(b, second, '回滚目标缺失时保留第 2 版', missing.cause);

  await publish(a, first, '准备稍后要破坏的第 1 版归档');
  await checkCurrent(a, first, '确认第 1 版已成功归档');
  await publish(c, second, '以另一个提交发布可用的第 2 版');
  await checkCurrent(c, second, '测试损坏的目标前，确认新提交的第 2 版生效');

  for (const [reason, content] of [
    ['归档内提交 ID 与目录不符', { ...first, commit: b }],
    ['归档没有保留人工确认', { ...first, commit: a, humanReview: false }],
  ] as const) {
    writeFileSync(artifactPath(root, a), JSON.stringify(content));
    const { cause } = await reject(`${reason}时应拒绝回滚`, () => rollback(root, a));
    await checkCurrent(c, second, `${reason}时应保留第 2 版`, cause);
  }
});
