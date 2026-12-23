import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type { AgentConfig, AgentSnapshot } from '../solution/src/config.ts';
import type * as Implementation from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { AgentProjects } = (await import(join(target, 'src', 'index.ts'))) as typeof Implementation;
const TRAVEL = 'qingchuan-travel';
const CENTER = 'haijia-center';
const NAME = '差旅核对助手';
const FIRST: AgentConfig = { instructions: '核对超标金额。', tools: ['calculator'] };
const SECOND: AgentConfig = {
  instructions: '汇总超标金额并整理异常。',
  tools: ['calculator', 'save_note'],
};
const THIRD: AgentConfig = { instructions: '按城市归类。', tools: [] };
const display = { compact: true, breakLength: Infinity, depth: 5 };

function check(expected: unknown, work: () => unknown, summary: string): void {
  let actual: unknown;
  try {
    actual = work();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${summary}\n期望：${inspect(expected, display)}\n实际：操作抛出异常 ${reason}`,
      {
        cause: error,
      },
    );
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${summary}\n期望：${inspect(expected, display)}\n实际：${inspect(actual, display)}`,
    );
  }
}

function fixture() {
  const service = new AgentProjects();
  const project = service.createProject(TRAVEL, NAME, FIRST);
  return { service, id: project.id };
}

/** 改动交出去的对象。对象已冻结时改不动，同样保护了内部数据。 */
function tamper(change: () => unknown): void {
  try {
    change();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
}

function snapshotView(snapshot?: AgentSnapshot) {
  return snapshot && [snapshot.version, snapshot.instructions, snapshot.tools];
}

test('项目与草稿只能在所属工作区读取或编辑', () => {
  check(
    [true, [true], [true], undefined, undefined, FIRST.instructions],
    () => {
      const { service, id } = fixture();
      const foreign = service.createProject(CENTER, NAME, SECOND);
      const rejected = service.saveDraft(CENTER, id, SECOND);
      return [
        service.getProject(TRAVEL, id)?.id === id && foreign.id !== id,
        service.listProjects(TRAVEL).map((project) => project.id === id && project.name === NAME),
        service
          .listProjects(CENTER)
          .map((project) => project.id === foreign.id && project.name === NAME),
        service.getProject(CENTER, id),
        rejected,
        service.getProject(TRAVEL, id)?.draft.instructions,
      ];
    },
    '访问项目时核对工作区编号，跨区写入须保持原草稿。',
  );
});

test('每个项目可独立修改自己的草稿', () => {
  check(
    [SECOND, FIRST, null, []],
    () => {
      const { service, id } = fixture();
      const other = service.createProject(TRAVEL, '发票初审助手', FIRST);
      const request: AgentConfig = {
        instructions: `  ${SECOND.instructions}  `,
        tools: [...SECOND.tools],
      };
      service.saveDraft(TRAVEL, id, request);
      tamper(() => request.tools.push('slow_task'));
      const saved = service.getProject(TRAVEL, id);
      return [
        saved?.draft,
        service.getProject(TRAVEL, other.id)?.draft,
        saved?.activeVersion,
        saved?.versions,
      ];
    },
    '保存时只写目标项目的草稿，随后修改提交参数也不会改仓储。',
  );
});

test('发布保留当时的指令和允许使用的工具', () => {
  check(
    [undefined, 1, FIRST.instructions, ['calculator']],
    () => {
      const { service, id } = fixture();
      const foreign = service.publish(CENTER, id);
      const version = service.publish(TRAVEL, id)?.versions[0];
      return [foreign, version?.version, version?.instructions, version?.tools];
    },
    '发布时检查项目归属，再把草稿指令和工具写进首个版本。',
  );
});

test('继续编辑草稿不会修改已发布版本', () => {
  check(
    [true, THIRD, FIRST.instructions, FIRST.tools],
    () => {
      const { service, id } = fixture();
      const published = service.publish(TRAVEL, id);
      tamper(() => published?.versions[0]?.tools.push('slow_task'));
      const read = service.getProject(TRAVEL, id);
      tamper(() => read?.versions[0]?.tools.push('save_note'));
      service.saveDraft(TRAVEL, id, THIRD);
      const after = service.getProject(TRAVEL, id);
      const version = after?.versions[0];
      return [after?.activeVersion === 1, after?.draft, version?.instructions, version?.tools];
    },
    '保存新草稿或修改返回的数组时，仓储内部的生效版本保持原样。',
  );
});

test('成功发布后生效引用指向新版本并保留旧版', () => {
  check(
    [2, [1, 2], [FIRST, SECOND], ['publish:1', 'publish:2'], undefined],
    () => {
      const { service, id } = fixture();
      service.publish(TRAVEL, id);
      service.saveDraft(TRAVEL, id, SECOND);
      const second = service.publish(TRAVEL, id);
      const duplicate = service.publish(TRAVEL, id);
      const current = service.getProject(TRAVEL, id);
      return [
        second?.activeVersion,
        current?.versions.map(({ version }) => version),
        current?.versions.map(({ instructions, tools }) => ({ instructions, tools })),
        current?.releases.map(({ action, version }) => `${action}:${version}`),
        duplicate,
      ];
    },
    '每次有效发布追加版本和发布记录，同时改变下次运行读取的版本引用。',
  );
});

test('新运行使用并记录受理时版本的指令和工具', () => {
  check(
    [
      undefined,
      undefined,
      true,
      [1, FIRST.instructions, FIRST.tools],
      ['待核对', 1, FIRST.instructions, FIRST.tools],
    ],
    () => {
      const { service, id } = fixture();
      const premature = service.acceptRun(TRAVEL, id, '未发布');
      service.publish(TRAVEL, id);
      service.saveDraft(TRAVEL, id, SECOND);
      const foreign = service.acceptRun(CENTER, id, '跨区受理');
      const run = service.acceptRun(TRAVEL, id, '待核对');
      if (!run) return undefined;
      const persisted = service.getRun(TRAVEL, run.id)?.agentSnapshot;
      tamper(() => run.agentSnapshot.tools.push('slow_task'));
      const executed = service.executeRun(TRAVEL, run.id, (input, snapshot) => [
        input,
        snapshot.version,
        snapshot.instructions,
        snapshot.tools,
      ]);
      return [
        premature,
        foreign,
        persisted?.projectId === id && persisted.projectName === NAME,
        snapshotView(persisted),
        executed,
      ];
    },
    '受理只读已发布版，记录和执行使用同一份配置值。',
  );
});

test('回退只能切到本项目的已有版本并保留历史', () => {
  check(
    [
      undefined,
      undefined,
      undefined,
      1,
      [1, 2],
      THIRD,
      ['publish:1', 'publish:2', 'rollback:1'],
      3,
    ],
    () => {
      const { service, id } = fixture();
      service.publish(TRAVEL, id);
      service.saveDraft(TRAVEL, id, SECOND);
      service.publish(TRAVEL, id);
      const another = service.createProject(TRAVEL, '发票初审助手', FIRST);
      service.publish(TRAVEL, another.id);
      service.saveDraft(TRAVEL, another.id, SECOND);
      service.publish(TRAVEL, another.id);
      service.saveDraft(TRAVEL, another.id, THIRD);
      service.publish(TRAVEL, another.id);
      service.saveDraft(TRAVEL, id, THIRD);
      const unavailable = service.rollback(TRAVEL, id, 3);
      const foreign = service.rollback(CENTER, id, 1);
      const same = service.rollback(TRAVEL, id, 2);
      const reset = service.rollback(TRAVEL, id, 1);
      const next = service.publish(TRAVEL, id);
      return [
        unavailable,
        foreign,
        same,
        reset?.activeVersion,
        reset?.versions.map(({ version }) => version),
        reset?.draft,
        reset?.releases.map(({ action, version }) => `${action}:${version}`),
        next?.activeVersion,
      ];
    },
    '回退校验目标属于本项目，只调整生效引用并追加操作记录。',
  );
});

test('回退后新运行使用目标版，已有运行继续使用原快照', () => {
  check(
    [
      [1, FIRST.instructions, FIRST.tools],
      [2, SECOND.instructions, SECOND.tools],
      [1, FIRST.instructions, FIRST.tools],
      ['第二批', 2, SECOND.instructions, SECOND.tools],
      undefined,
    ],
    () => {
      const { service, id } = fixture();
      service.publish(TRAVEL, id);
      const first = service.acceptRun(TRAVEL, id, '第一批');
      service.saveDraft(TRAVEL, id, SECOND);
      service.publish(TRAVEL, id);
      const second = service.acceptRun(TRAVEL, id, '第二批');
      service.rollback(TRAVEL, id, 1);
      const third = service.acceptRun(TRAVEL, id, '第三批');
      if (!first || !second || !third) return undefined;
      const executed = service.executeRun(TRAVEL, second.id, (input, snapshot) => [
        input,
        snapshot.version,
        snapshot.instructions,
        snapshot.tools,
      ]);
      return [
        snapshotView(service.getRun(TRAVEL, first.id)?.agentSnapshot),
        snapshotView(service.getRun(TRAVEL, second.id)?.agentSnapshot),
        snapshotView(service.getRun(TRAVEL, third.id)?.agentSnapshot),
        executed,
        service.getRun(CENTER, second.id),
      ];
    },
    '延迟执行和历史回放都要读受理时保存的快照。',
  );
});
