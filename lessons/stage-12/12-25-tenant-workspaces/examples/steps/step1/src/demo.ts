import { colleague, createSample, haijia, qingchuan } from './fixture.ts';
import { ServiceError } from './types.ts';
import { createWorkspace, listRuns, listTenants, listWorkspaces } from './workspaces.ts';

const state = createSample();

function show(label: string, value: () => string): void {
  try {
    console.log(`${label}：${value()}`);
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    console.log(`${label}：${error.status} ${error.message}`);
  }
}

console.log('第 1 幕 · 同一账号可以进入两个租户');
show('可进入的租户', () =>
  listTenants(state, qingchuan)
    .tenants.map(({ name }) => name)
    .join('、'),
);
show('晴川商旅', () =>
  listWorkspaces(state, qingchuan)
    .map(({ name, id }) => `${name}（${id}）`)
    .join('、'),
);
show('海岬商贸', () =>
  listWorkspaces(state, haijia)
    .map(({ name, id }) => `${name}（${id}）`)
    .join('、'),
);

console.log('\n第 2 幕 · 在晴川商旅创建自己的工作区');
show('创建', () => createWorkspace(state, qingchuan, ' 华东报销 ').name);
show('创建后的列表', () =>
  listWorkspaces(state, qingchuan)
    .map(({ name }) => name)
    .join('、'),
);

console.log('\n第 3 幕 · 在工作区内读取运行记录');
show('差旅复核的运行记录', () =>
  listRuns(state, qingchuan, 'qingchuan-review')
    .map(({ title }) => title)
    .join('、'),
);
show('同租户另一账号打开差旅复核', () =>
  listRuns(state, colleague, 'qingchuan-review')
    .map(({ title }) => title)
    .join('、'),
);
