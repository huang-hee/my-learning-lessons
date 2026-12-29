import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { listJson, readText } from './support.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/sync.ts', import.meta.url));

function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
  });
  return { status, stdout, stderr };
}

/** 一个只有声明文件的仓库，用完删掉 */
function repository(t, manifests) {
  const root = mkdtempSync(join(tmpdir(), 'studio-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [dir, manifest] of Object.entries(manifests)) {
    write(join(root, dir, 'studio-sync.json'), JSON.stringify(manifest));
  }
  return root;
}

function write(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const KERNEL = 'projects/studio/engine/kernel';
const LESSON = 'lessons/stage-13/13-8-pure-scheduler';
const consumers = {
  [KERNEL]: { copy: { 'contract/contract.go': 'bindings/go/contract.go' } },
  [LESSON]: {
    copy: {
      'starter/contract/contract.go': 'bindings/go/contract.go',
      'tests/fixtures/kernel/L1': 'fixtures/kernel/L1',
      'tests/fixtures/plan': 'fixtures/plan',
    },
  },
};

test('这个仓库里同步出去的副本都和契约包一致', () => {
  const { status, stderr } = run('--check');
  assert.equal(status, 0, stderr);
});

test('写入之后核对通过，再写一次什么都不动', (t) => {
  const root = repository(t, consumers);
  assert.equal(run('--check', '--root', root).status, 1);
  assert.equal(run('--root', root).status, 0);
  assert.equal(run('--check', '--root', root).status, 0);
  assert.match(run('--root', root).stdout, /写入 0 个/);

  const code = readFileSync(join(root, KERNEL, 'contract/contract.go'), 'utf8');
  const [header, blank, ...rest] = code.split('\n');
  assert.match(header, /^\/\/ Code generated .*bindings\/go\/contract\.go\. DO NOT EDIT\.$/);
  assert.equal(blank, '');
  assert.equal(rest.join('\n'), readText('bindings/go/contract.go'));
  for (const name of listJson('fixtures/kernel/L1/')) {
    const copy = readFileSync(join(root, LESSON, `tests/fixtures/kernel/L1/${name}.json`), 'utf8');
    assert.equal(copy, readText(`fixtures/kernel/L1/${name}.json`));
  }
});

test('改了任何一份副本、少一份、多一份都判得出，指到文件', (t) => {
  const root = repository(t, consumers);
  run('--root', root);
  const sample = `${LESSON}/tests/fixtures/kernel/L1/hello-claim.json`;
  for (const path of [
    `${KERNEL}/contract/contract.go`,
    `${LESSON}/starter/contract/contract.go`,
    sample,
  ]) {
    const before = readFileSync(join(root, path), 'utf8');
    appendFileSync(join(root, path), '\n');
    const { status, stderr } = run('--check', '--root', root);
    assert.equal(status, 1);
    assert.ok(stderr.includes(`${path}：和契约包里的不一样`), stderr);
    // 只核对，不改文件
    assert.equal(readFileSync(join(root, path), 'utf8'), `${before}\n`);
    assert.equal(run('--root', root).status, 0);
  }
  rmSync(join(root, sample));
  assert.match(run('--check', '--root', root).stderr, /hello-claim\.json：还没有同步/);
  run('--root', root);

  const extra = `${LESSON}/tests/fixtures/kernel/L1/mine.json`;
  write(join(root, extra), '{}');
  assert.equal(run('--check', '--root', root).status, 1);
  // 多出来的不替人删
  assert.equal(run('--root', root).status, 1);
  assert.equal(readFileSync(join(root, extra), 'utf8'), '{}');
});

test('下一级的起始代码和上一级的答案逐文件相同，列出的除外', (t) => {
  const next = 'lessons/stage-13/13-9-concurrent-dag';
  const root = repository(t, {
    [next]: {
      same: [{ dir: 'starter', as: '../13-8-pure-scheduler/solution', except: ['branch.go'] }],
    },
  });
  const solution = join(root, LESSON, 'solution');
  const starter = join(root, next, 'starter');
  write(join(solution, 'kernel.go'), 'package kernel\n');
  write(join(solution, 'internal/ready.go'), 'package internal\n');
  cpSync(solution, starter, { recursive: true });
  const check = () => run('--check', '--root', root);
  assert.match(check().stderr, /except 里的 branch\.go 两边都没有/);
  write(join(starter, 'branch.go'), 'package kernel // 要填的\n');
  assert.equal(check().status, 0);

  write(join(starter, 'internal/ready.go'), 'package internal // 走样\n');
  assert.match(
    check().stderr,
    /starter\/internal\/ready\.go：和 .*13-8-pure-scheduler\/solution 里的不一样/,
  );
  cpSync(solution, starter, { recursive: true });
  write(join(starter, 'extra.go'), 'package kernel\n');
  assert.match(check().stderr, /starter\/extra\.go：多出来的/);
  rmSync(join(starter, 'extra.go'));
  rmSync(join(starter, 'kernel.go'));
  assert.match(check().stderr, /starter\/kernel\.go：缺少/);
});

test('声明写错了报错，不往声明所在的目录外面写', (t) => {
  const invalid = [
    [{ copy: { '../outside.go': 'bindings/go/contract.go' } }, /要在这个文件所在的目录里/],
    [{ copy: { 'a.go': '../lesson-kit-go/lessonkit.go' } }, /bindings\/ 或 fixtures\//],
    [{ copy: { 'a.go': 'bindings/../../lesson-kit-go/lessonkit.go' } }, /bindings\/ 或 fixtures\//],
    [{ copy: { 'a.json': 'fixtures/none.json' } }, /契约包里没有/],
    [{ copies: {} }, /不认识的字段 copies/],
    [{ same: [{ dir: 'starter' }] }, /dir 和 as/],
  ];
  for (const [manifest, message] of invalid) {
    const { status, stderr } = run('--root', repository(t, { [KERNEL]: manifest }));
    assert.equal(status, 1);
    assert.match(stderr, message);
  }
});
