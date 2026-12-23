// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  Stage12AgentConfig,
  Stage12AgentProject,
  Stage12AgentProjectSummary,
} from '@mll/contracts';
import { AgentProjects } from '../src/AgentProjects';
import { ApiError } from '../src/api';
import { ProjectPicker } from '../src/ProjectPicker';
import { RunSnapshot } from '../src/RunSnapshot';

const createdAt = '2026-01-01T00:00:00.000Z';
const name = '差旅核对助手';
const original: Stage12AgentConfig = { instructions: '核对住宿金额。', tools: ['calculator'] };
const v1 = { version: 1, createdAt, ...original };
const v2 = {
  version: 2,
  createdAt,
  instructions: '核对住宿标准并申请保存笔记。',
  tools: ['calculator', 'save_note'] as Stage12AgentConfig['tools'],
};

const draftProject: Stage12AgentProject = {
  id: 'travel',
  name,
  workspaceId: 'scope',
  draft: original,
  revision: 1,
  activeVersion: null,
  versions: [],
  releases: [],
  createdAt,
  updatedAt: createdAt,
};
const firstProject: Stage12AgentProject = {
  ...draftProject,
  revision: 2,
  activeVersion: 1,
  versions: [v1],
  releases: [{ action: 'publish', version: 1, createdAt }],
};

function summary(project: Stage12AgentProject): Stage12AgentProjectSummary {
  const { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt } = project;
  const active = project.versions.find(({ version }) => version === activeVersion) ?? null;
  return { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt, active };
}

function projectApi(initial?: Stage12AgentProject, canWrite = true) {
  let project = initial;
  function current() {
    if (!project) throw new Error('test project missing');
    return project;
  }
  return {
    listProjects: vi.fn(() =>
      Promise.resolve({ projects: project ? [summary(project)] : [], canWrite }),
    ),
    getProject: vi.fn(() => Promise.resolve(current())),
    createProject: vi.fn((workspaceId: string, title: string, draft: Stage12AgentConfig) => {
      project = { ...draftProject, workspaceId, name: title, draft };
      return Promise.resolve(project);
    }),
    saveDraft: vi.fn((_id: string, revision: number, draft: Stage12AgentConfig) => {
      project = { ...current(), revision: revision + 1, draft };
      return Promise.resolve(project);
    }),
    publishProject: vi.fn((_id: string, revision: number) => {
      const before = current();
      const version = before.versions.length + 1;
      project = {
        ...before,
        revision: revision + 1,
        activeVersion: version,
        versions: [...before.versions, { ...before.draft, version, createdAt }],
        releases: [...before.releases, { action: 'publish', version, createdAt }],
      };
      return Promise.resolve(project);
    }),
    rollbackProject: vi.fn((_id: string, revision: number, version: number) => {
      const before = current();
      project = {
        ...before,
        revision: revision + 1,
        activeVersion: version,
        releases: [...before.releases, { action: 'rollback', version, createdAt }],
      };
      return Promise.resolve(project);
    }),
  };
}

afterEach(cleanup);

it('创建草稿、发布两个版本并回退，仍可查看历史版本与固定运行快照', async () => {
  const api = projectApi();
  const user = userEvent.setup();
  const useProject = vi.fn();
  render(
    <>
      <AgentProjects api={api} workspaceId="scope" onUseProject={useProject} />
      <RunSnapshot snapshot={{ projectId: 'travel', projectName: name, ...v2 }} />
    </>,
  );

  await user.click(await screen.findByRole('button', { name: '新建项目' }));
  await user.type(screen.getByRole('textbox', { name: '项目名称' }), name);
  await user.type(screen.getByRole('textbox', { name: '运行指令' }), original.instructions);
  await user.click(screen.getByRole('checkbox', { name: '计算器' }));
  await user.click(screen.getByRole('button', { name: '创建项目' }));
  expect(api.createProject).toHaveBeenCalledWith('scope', name, original, expect.any(AbortSignal));

  await user.click(await screen.findByRole('button', { name: '发布首版' }));
  expect(
    within(screen.getByRole('region', { name: '当前配置' })).getByText('暂无已发布版本'),
  ).toBeDefined();
  await user.click(screen.getByRole('button', { name: '确认发布' }));
  expect(await screen.findByText('v1 已发布')).toBeDefined();

  await user.click(screen.getByRole('button', { name: '编辑草稿' }));
  const instructions = screen.getByRole('textbox', { name: '运行指令' });
  await user.clear(instructions);
  await user.type(instructions, v2.instructions);
  await user.click(screen.getByRole('checkbox', { name: '保存笔记' }));
  await user.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(api.saveDraft).toHaveBeenCalledWith(
    'travel',
    2,
    {
      instructions: v2.instructions,
      tools: v2.tools,
    },
    expect.any(AbortSignal),
  );
  await user.click(await screen.findByRole('button', { name: '对比并发布' }));
  expect(screen.getByText('新增 保存笔记')).toBeDefined();
  api.publishProject.mockRejectedValueOnce(new Error('network'));
  await user.click(screen.getByRole('button', { name: '确认发布' }));
  expect(await screen.findByText('发布版本失败')).toBeDefined();
  await user.click(screen.getByRole('button', { name: '确认发布' }));
  expect(await screen.findByText('v2 已发布')).toBeDefined();

  await user.click(screen.getByRole('button', { name: '查看 v1' }));
  expect(screen.getByText('移除 保存笔记')).toBeDefined();
  await user.click(screen.getByRole('button', { name: '回退到 v1' }));
  await user.click(screen.getByRole('button', { name: '确认回退' }));
  expect(await screen.findByText('已回退到 v1')).toBeDefined();
  expect(api.rollbackProject).toHaveBeenCalledWith('travel', 4, 1, expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: '查看 v2' })).toBeDefined();
  expect(
    within(screen.getByRole('region', { name: '发布历史' })).getByText('回退到 v1'),
  ).toBeDefined();

  const run = within(screen.getByRole('region', { name: '运行版本' }));
  expect(run.getByRole('heading', { name: `${name} v2` })).toBeDefined();
  expect(run.getByText('计算器、保存笔记')).toBeDefined();
  await user.click(screen.getByRole('button', { name: '用于新运行' }));
  expect(useProject).toHaveBeenCalledWith('travel');
});

it('乐观锁冲突后保留输入，核对服务端草稿并确认退出后才能放弃', async () => {
  const api = projectApi(firstProject);
  const user = userEvent.setup();
  const dirty = vi.fn();
  const newer = {
    ...firstProject,
    revision: 3,
    draft: { ...original, instructions: '另一页的草稿。' },
  };
  api.listProjects.mockResolvedValueOnce({ projects: [summary(firstProject)], canWrite: true });
  api.listProjects.mockResolvedValue({ projects: [summary(newer)], canWrite: true });
  api.getProject.mockResolvedValueOnce(firstProject).mockResolvedValueOnce(newer);
  api.saveDraft.mockRejectedValueOnce(
    new ApiError(409, {
      code: 'invalid_request',
      message: '项目已更新',
      retryable: false,
    }),
  );
  render(<AgentProjects api={api} workspaceId="scope" onDirtyChange={dirty} />);

  await user.click(await screen.findByRole('button', { name: '编辑草稿' }));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '运行指令' });
  await user.clear(input);
  await user.type(input, '当前页保留的草稿。');
  expect(dirty).toHaveBeenLastCalledWith(true);
  await user.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(await screen.findByText('项目有更新，请重新核对')).toBeDefined();
  await user.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByText('另一页的草稿。')).toBeDefined();
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '运行指令' }).value).toBe(
    '当前页保留的草稿。',
  );
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存草稿' }).disabled).toBe(true);
  await user.click(screen.getByRole('button', { name: '保留输入并继续编辑' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存草稿' }).disabled).toBe(false);
  await user.click(screen.getByRole('button', { name: '取消' }));
  await user.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '运行指令' }).value).toBe(
    '当前页保留的草稿。',
  );
  await user.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(await screen.findByText('草稿已保存')).toBeDefined();
  expect(api.saveDraft).toHaveBeenLastCalledWith(
    'travel',
    3,
    {
      ...original,
      instructions: '当前页保留的草稿。',
    },
    expect.any(AbortSignal),
  );
  await user.click(screen.getByRole('button', { name: '编辑草稿' }));
  await user.clear(screen.getByRole('textbox', { name: '运行指令' }));
  await user.click(screen.getByRole('button', { name: '取消' }));
  await user.click(screen.getByRole('button', { name: '放弃修改' }));
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(api.saveDraft).toHaveBeenCalledTimes(2);
});

it('加载失败可重试，只读项目可以查看历史但没有写入操作', async () => {
  const api = projectApi(firstProject, false);
  api.listProjects.mockRejectedValueOnce(new Error('offline'));
  const user = userEvent.setup();
  render(<AgentProjects api={api} workspaceId="scope" />);

  await user.click(await screen.findByRole('button', { name: '重试加载项目' }));
  expect(await screen.findByText('当前仅可查看')).toBeDefined();
  expect(screen.queryByRole('button', { name: '新建项目' })).toBeNull();
  expect(screen.queryByRole('button', { name: '编辑草稿' })).toBeNull();
  await user.click(await screen.findByRole('button', { name: '查看 v1' }));
  expect(screen.getByRole('region', { name: '版本详情' })).toBeDefined();
  expect(screen.queryByRole('button', { name: '回退到 v1' })).toBeNull();
});

it('运行表单只列生效项目，切换工作区后移除旧空间选项和已选有效状态', async () => {
  const api = projectApi(firstProject);
  const user = userEvent.setup();
  const onChange = vi.fn();
  const onSelectionValidityChange = vi.fn();
  api.listProjects.mockResolvedValueOnce({
    projects: [
      summary(firstProject),
      summary({ ...draftProject, id: 'pending', name: '只有草稿的项目' }),
    ],
    canWrite: true,
  });
  const props = { api, onChange, onSelectionValidityChange };
  const view = render(<ProjectPicker {...props} workspaceId="scope" value="" />);
  expect(onSelectionValidityChange).toHaveBeenLastCalledWith(true);
  const option = await screen.findByRole('option', { name: `${name} v1` });
  expect(screen.queryByRole('option', { name: '只有草稿的项目' })).toBeNull();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Agent 项目' }), option);
  expect(onChange).toHaveBeenCalledWith('travel');

  view.rerender(<ProjectPicker {...props} workspaceId="scope" value="travel" />);
  expect(screen.getByText('发起运行时使用项目当时的生效版本。')).toBeDefined();
  api.listProjects.mockResolvedValueOnce({ projects: [], canWrite: true });
  view.rerender(<ProjectPicker {...props} workspaceId="another" value="travel" />);
  expect(screen.queryByRole('option', { name: `${name} v1` })).toBeNull();
  await waitFor(() => expect(onSelectionValidityChange).toHaveBeenLastCalledWith(false));
  expect(
    await screen.findByText('当前工作区无法使用已选项目。请选择其他项目或默认助手。'),
  ).toBeDefined();
});

it('按服务端的字符口径校验项目名称和运行指令', async () => {
  const api = projectApi();
  const user = userEvent.setup();
  render(<AgentProjects api={api} workspaceId="scope" />);

  await user.click(await screen.findByRole('button', { name: '新建项目' }));
  const title = screen.getByRole('textbox', { name: '项目名称' });
  const instructions = screen.getByRole('textbox', { name: '运行指令' });
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '创建项目' });
  const validName = '𠮷'.repeat(48);
  const validInstructions = '核对金额🏨'.repeat(400);

  fireEvent.change(title, { target: { value: `${validName}𠮷` } });
  fireEvent.change(instructions, { target: { value: `${validInstructions}。` } });
  expect(screen.getByText('最多输入 48 个字符。')).toBeDefined();
  expect(screen.getByText('最多输入 2000 个字符。')).toBeDefined();
  expect(submit.disabled).toBe(true);

  fireEvent.change(title, { target: { value: ` ${validName} ` } });
  fireEvent.change(instructions, { target: { value: ` ${validInstructions} ` } });
  await user.click(submit);
  expect(api.createProject).toHaveBeenCalledWith(
    'scope',
    validName,
    { instructions: validInstructions, tools: [] },
    expect.any(AbortSignal),
  );
});

it('已切换的运行表单忽略旧工作区迟到的项目列表', async () => {
  let resolveOld!: (value: { projects: Stage12AgentProjectSummary[]; canWrite: boolean }) => void;
  const api = projectApi();
  const old = new Promise<{ projects: Stage12AgentProjectSummary[]; canWrite: boolean }>(
    (resolve) => {
      resolveOld = resolve;
    },
  );
  api.listProjects.mockReturnValueOnce(old);
  const props = { api, onChange: vi.fn() };
  const view = render(<ProjectPicker {...props} workspaceId="old" />);
  view.rerender(<ProjectPicker {...props} workspaceId="new" />);
  expect(await screen.findByText('当前工作区暂无已发布的 Agent 项目。')).toBeDefined();

  await act(async () => {
    resolveOld({ projects: [summary(firstProject)], canWrite: true });
    await old;
  });
  expect(screen.queryByRole('option', { name: `${name} v1` })).toBeNull();
});

it('列表只带生效版本，选中项目后单独读取版本记录，失败可以重试', async () => {
  const api = projectApi(firstProject);
  const other = { ...draftProject, id: 'other', name: '合同核对助手' };
  api.listProjects.mockResolvedValue({
    projects: [summary(firstProject), summary(other)],
    canWrite: true,
  });
  api.getProject.mockRejectedValueOnce(new Error('offline'));
  const user = userEvent.setup();
  render(<AgentProjects api={api} workspaceId="scope" />);

  expect(await screen.findByText('无法读取版本记录。')).toBeDefined();
  expect(screen.getByText(original.instructions)).toBeDefined();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '编辑草稿' }).disabled).toBe(false);
  await user.click(screen.getByRole('button', { name: '重试读取版本' }));
  expect(await screen.findByRole('button', { name: '查看 v1' })).toBeDefined();
  expect(api.getProject).toHaveBeenLastCalledWith('scope', 'travel', expect.any(AbortSignal));

  await user.click(screen.getByRole('button', { name: /合同核对助手/ }));
  expect(screen.queryByRole('region', { name: '版本记录' })).toBeNull();
  expect(api.getProject).toHaveBeenCalledTimes(2);
});

it('项目数量已满时说明上限，不当成同名或版本冲突', async () => {
  const api = projectApi();
  api.createProject.mockRejectedValueOnce(
    new ApiError(409, {
      code: 'invalid_request',
      message: '每个工作区最多创建 50 个 Agent 项目',
      retryable: false,
      details: { reason: 'quota_exceeded', resource: 'projects', limit: 50 },
    }),
  );
  const user = userEvent.setup();
  render(<AgentProjects api={api} workspaceId="scope" />);
  await user.click(await screen.findByRole('button', { name: '新建项目' }));
  await user.type(screen.getByRole('textbox', { name: '项目名称' }), name);
  await user.type(screen.getByRole('textbox', { name: '运行指令' }), original.instructions);
  await user.click(screen.getByRole('button', { name: '创建项目' }));
  expect(await screen.findByText('每个工作区最多创建 50 个 Agent 项目。')).toBeDefined();
  expect(screen.queryByText(/同名项目/)).toBeNull();
});
