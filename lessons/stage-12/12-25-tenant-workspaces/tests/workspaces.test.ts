import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import { colleague, createSample, haijia, observer, qingchuan } from '../solution/src/fixture.ts';
import type * as Module from '../solution/src/workspaces.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution/', import.meta.url));
const { createRun, createWorkspace, getWorkspace, listRuns, listTenants, listWorkspaces, readRun } =
  (await import(join(target, 'src', 'workspaces.ts'))) as typeof Module;

function check(actual: unknown, expected: unknown, message: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${message}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`,
    );
  }
}

function checkStatus(action: () => unknown, status: number, message: string): void {
  let actual: unknown;
  try {
    action();
    actual = '操作成功';
  } catch (error) {
    actual = error instanceof Error && 'status' in error ? error.status : String(error);
  }
  check(actual, status, message);
}

test('只列出当前身份获得授权的租户', () => {
  const state = createSample();
  check(
    listTenants(state, qingchuan),
    {
      tenants: [
        { id: 'g2-demo', name: '晴川商旅', canWrite: true },
        { id: 'g7-demo', name: '海岬商贸', canWrite: true },
      ],
      defaultTenantId: 'g2-demo',
    },
    '同一账号查询自己的两个租户',
  );
  check(
    listTenants(state, observer).tenants,
    [{ id: 'g2-demo', name: '晴川商旅', canWrite: false }],
    '只读账号查询可进入的租户',
  );
  state.grants = [];
  check(
    listTenants(state, qingchuan),
    { tenants: [], defaultTenantId: null },
    '没有剩余授权时不返回租户或默认项',
  );
});

test('只列出当前身份在目标租户拥有的工作区', () => {
  const state = createSample();
  check(
    listWorkspaces(state, qingchuan),
    [
      { id: 'qingchuan-ops', name: '运营中心' },
      { id: 'qingchuan-review', name: '差旅复核' },
    ],
    '当前账号打开晴川商旅的工作区列表',
  );
  check(
    listWorkspaces(state, colleague),
    [{ id: 'colleague-ops', name: '运营中心' }],
    '另一账号打开同一个租户的工作区列表',
  );
});

test('同名工作区保留各自的编号和所属租户', () => {
  const state = createSample();
  check(
    [listWorkspaces(state, qingchuan), listWorkspaces(state, haijia)].map((items) =>
      items.filter(({ name }) => name === '运营中心').map(({ id }) => id),
    ),
    [['qingchuan-ops'], ['haijia-ops']],
    '分别打开两个租户的同名「运营中心」',
  );
});

test('同一身份能在已授权租户创建多个个人工作区', () => {
  const state = createSample();
  const before = listWorkspaces(state, qingchuan);
  const first = createWorkspace(state, qingchuan, ' 华东报销 ');
  const second = createWorkspace(state, qingchuan, '华南报销');
  check(first.name, '华东报销', '创建工作区时清理名称首尾空白');
  check(first.id !== second.id, true, '不同个人工作区取得不同 ID');
  check(getWorkspace(state, qingchuan, first.id), first, '使用稳定 ID 读回新建的工作区');
  check(listWorkspaces(state, qingchuan), [...before, first, second], '新建后保留原有工作区');
  checkStatus(() => createWorkspace(state, qingchuan, '华东报销'), 409, '同一范围的同名创建');
  checkStatus(() => createWorkspace(state, qingchuan, ' '), 400, '工作区名称为空');
  checkStatus(() => createWorkspace(state, qingchuan, '报'.repeat(49)), 400, '工作区名称超长');
  const sameName = createWorkspace(state, haijia, first.name);
  check(sameName.id !== first.id, true, '另一个租户允许创建同名工作区');
});

test('未获授权的租户拒绝创建工作区并保持原数据', () => {
  const state = createSample();
  const before = structuredClone(state.workspaces);
  const otherScope = { ...colleague, tenantId: haijia.tenantId };
  checkStatus(() => listWorkspaces(state, otherScope), 403, '仅有晴川商旅授权时请求海岬商贸列表');
  checkStatus(
    () => createWorkspace(state, otherScope, '华东报销'),
    403,
    '仅有晴川商旅授权时在海岬商贸创建',
  );
  checkStatus(() => createWorkspace(state, observer, '华东报销'), 403, '只读账号创建工作区');
  check(state.workspaces, before, '拒绝创建后，个人工作区列表仍保留原数据');
});

test('读取前同时检查目标工作区所属租户和当前身份授权', () => {
  const state = createSample();
  check(
    listRuns(state, haijia, 'haijia-ops').map(({ id }) => id),
    ['haijia-run'],
    '有海岬商贸授权时读取自己的运营中心',
  );
  let reads = 0;
  const protectedState = {
    ...state,
    get runs() {
      reads += 1;
      return state.runs;
    },
  };
  checkStatus(
    () => listRuns(protectedState, qingchuan, 'haijia-ops'),
    404,
    '当前选择晴川商旅时读取海岬商贸工作区',
  );
  protectedState.grants = state.grants.filter((grant) => grant.tenantId !== haijia.tenantId);
  checkStatus(() => listRuns(protectedState, haijia, 'haijia-ops'), 403, '租户授权撤销后重新读取');
  check(reads, 0, '工作区范围或租户授权校验失败时不查询运行记录');
});

test('同租户的其他用户无法读写不属于自己的个人工作区', () => {
  const state = createSample();
  const before = structuredClone(state.runs);
  checkStatus(
    () => getWorkspace(state, colleague, 'qingchuan-review'),
    404,
    '同租户的另一账号读取工作区资料',
  );
  checkStatus(() => listRuns(state, colleague, 'qingchuan-review'), 404, '另一账号列出区内记录');
  checkStatus(
    () => createRun(state, colleague, 'qingchuan-review', '另一账号的运行'),
    404,
    '另一账号在该工作区新建运行记录',
  );
  checkStatus(
    () => createRun(state, observer, 'observer-ops', '只读账号的运行'),
    403,
    '只读账号在自己的工作区新建运行记录',
  );
  check(state.runs, before, '拒绝写入后，运行记录仍保留原数据');
});

test('资源必须属于请求所选工作区，另一授权工作区的资源也不能混入', () => {
  const state = createSample();
  const workspaceId = 'qingchuan-review';
  const run = createRun(state, qingchuan, workspaceId, '复核运行');
  check(run.workspaceId, workspaceId, '运行记录留在发起时所选工作区');
  check(readRun(state, qingchuan, workspaceId, run.id), run, '在原工作区读回记录');
  check(
    listRuns(state, qingchuan, workspaceId).map(({ id }) => id),
    ['review-run', run.id],
    '完整列出差旅复核自身的运行记录',
  );
  checkStatus(
    () => readRun(state, qingchuan, 'qingchuan-ops', run.id),
    404,
    '切回自己的运营中心后读取差旅复核中的记录',
  );
});
