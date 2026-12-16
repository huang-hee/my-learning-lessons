import { join } from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { SERVICE_HOOK_TIMEOUT_MS } from '@mll/lesson-kit/services';
import type { MessageV2, Part } from '../solution/src/versions/parts.ts';
import type * as V1Module from '../solution/src/versions/v1.ts';
import type * as V2Module from '../solution/src/versions/v2.ts';
import {
  check,
  describeError,
  learnerMigrations,
  lessonDir,
  startDatabases,
  type Databases,
  type TestDatabase,
} from './support.ts';

// 三版代码用课程目录里参考答案的那份：判的是学习者写的迁移，不是这三个文件
const versions = join(lessonDir, 'solution', 'src', 'versions');
const v1 = (await import(join(versions, 'v1.ts'))) as typeof V1Module;
const v2 = (await import(join(versions, 'v2.ts'))) as typeof V2Module;
const v3 = (await import(join(versions, 'v3.ts'))) as typeof V2Module;

let databases: Databases;
beforeAll(async () => {
  databases = await startDatabases();
}, SERVICE_HOOK_TIMEOUT_MS);
afterAll(async () => {
  await databases?.stop();
}, SERVICE_HOOK_TIMEOUT_MS);

const STEP_NAMES = ['第 ① 步（先加）', '第 ② 步（回填）', '第 ③ 步（最后删）'];

/** 学习者的 migrations：0001_init 加三步，一共 4 个 */
async function loadSteps() {
  const migrations = await learnerMigrations();
  check(
    migrations.length === 4 && migrations[0]!.id === '0001_init',
    'migrations 目录里应有 4 个迁移：给出的 0001_init，加上三步变更各一个（文件名按顺序编号，如 0002_add_parts.up.sql）',
    '0001_init 和另外 3 个 .up.sql',
    migrations.map((m) => m.id).join('、') || '（没有）',
  );
  return migrations;
}

/** 判题自己执行迁移文件（不经过 migrate.ts）：一个文件一个事务 */
async function apply(pool: Pool, sql: string, what: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw new Error(`执行${what}时出错\n期望：执行成功\n实际：${describeError(error)}`, {
      cause: error,
    });
  } finally {
    client.release();
  }
}

const SESSION = 'ses_change';
let clock = Date.parse('2026-03-01T00:00:00.000Z');
const nextTime = () => new Date((clock += 1000)).toISOString();
const text = (value: string): Part[] => [{ type: 'text', text: value }];

/** 某一版代码做一件事；出错时说清是哪一版、在哪一步之后、做什么出的错 */
async function as<T>(who: string, when: string, what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    // v3 只写 parts：content 还不能为空时会报 23502
    const hint =
      code === '23502' && describeError(error).includes('"content"')
        ? '（v3 不写 content，第 ① 步要让 content 可以为空）'
        : '';
    throw new Error(
      `${when}，${who}${what}时出错${hint}\n期望：正常${what}\n实际：${describeError(error)}`,
      {
        cause: error,
      },
    );
  }
}

/** 准备一个库：建表、插入会话，旧版写一条，执行第 ① 步，旧版、新版各写一条 */
async function throughStep1(db: TestDatabase, steps: Awaited<ReturnType<typeof loadSteps>>) {
  await apply(db.pool, steps[0]!.up, ' 0001_init');
  await db.pool.query("insert into sessions values ($1, 'user_1', '改格式', now(), now())", [
    SESSION,
  ]);
  const before = { id: 'msg_01', sessionId: SESSION, role: 'user' as const, createdAt: nextTime() };
  await v1.addMessage(db.pool, { ...before, content: '第 ① 步之前旧版写的' });
  await apply(db.pool, steps[1]!.up, STEP_NAMES[0]!);
  const when = `${STEP_NAMES[0]}之后`;
  await Promise.all([
    as('旧版 v1 ', when, '写消息', () =>
      v1.addMessage(db.pool, {
        id: 'msg_02',
        sessionId: SESSION,
        role: 'user',
        content: 'v1 写的',
        createdAt: nextTime(),
      }),
    ),
    as('过渡版 v2 ', when, '写消息', () =>
      v2.addMessage(db.pool, {
        id: 'msg_03',
        sessionId: SESSION,
        role: 'assistant',
        parts: V2_PARTS,
        createdAt: nextTime(),
      }),
    ),
  ]);
}

// v2 写的这条带图片：content 里只有文字，回填时不能拿 content 覆盖它的 parts
const V2_PARTS: Part[] = [
  { type: 'text', text: 'v2 写的' },
  { type: 'image', url: 'https://example.com/dog.png' },
];
const EXPECTED_AFTER_1 = ['第 ① 步之前旧版写的', 'v1 写的', 'v2 写的'];
const PARTS_AFTER_1 = [text('第 ① 步之前旧版写的'), text('v1 写的'), V2_PARTS];

/** jsonb 不保留键的顺序：显示和比较前统一成 type 在前的写法 */
function show(parts: readonly Part[] | null): string {
  if (!Array.isArray(parts)) return 'parts 为空';
  return JSON.stringify(
    (parts as readonly unknown[]).map((item) => {
      const p = item as { type?: unknown; text?: unknown; url?: unknown } | null;
      if (p === null || typeof p !== 'object') return p;
      return p.type === 'text' ? { type: p.type, text: p.text } : { type: p.type, url: p.url };
    }),
  );
}

function describeParts(list: MessageV2[]): string {
  return list.map((m) => `${m.id}: ${show(m.parts)}`).join('；') || '（没有消息）';
}

function partsMatch(list: MessageV2[], expected: Part[][]): boolean {
  return (
    list.length === expected.length && list.every((m, i) => show(m.parts) === show(expected[i]!))
  );
}

const describeExpected = (expected: Part[][]) => expected.map(show).join('；');

const IMAGE: Part[] = [
  { type: 'text', text: '看图：' },
  { type: 'image', url: 'https://example.com/cat.png' },
];
const AFTER_2 = [...PARTS_AFTER_1, text('回填后 v2 写的'), IMAGE];
const AFTER_3 = [...AFTER_2, text('删列后 v3 写的')];

type Steps = Awaited<ReturnType<typeof loadSteps>>;

async function stage1(db: TestDatabase, steps: Steps): Promise<void> {
  await throughStep1(db, steps);
  const when = `${STEP_NAMES[0]}之后`;
  const read1 = await as('旧版 v1 ', when, '读消息', () => v1.listMessages(db.pool, SESSION));
  check(
    read1.map((m) => m.content).join('｜') === EXPECTED_AFTER_1.join('｜'),
    `${when}旧版 v1 还在运行，它从 content 读到的应是每条消息的文字，包括 v2 写的那条`,
    EXPECTED_AFTER_1.join('｜'),
    read1.map((m) => String(m.content)).join('｜'),
  );
  const read2 = await as('过渡版 v2 ', when, '读消息', () => v2.listMessages(db.pool, SESSION));
  check(
    partsMatch(read2, PARTS_AFTER_1),
    `${when}过渡版 v2 优先读 parts，parts 为空时才退回 content。旧版写的行 parts 应是空的（加列时不要给默认值），v2 才能读到 content`,
    describeExpected(PARTS_AFTER_1),
    describeParts(read2),
  );
}

async function stage2(db: TestDatabase, steps: Steps): Promise<void> {
  await apply(db.pool, steps[2]!.up, STEP_NAMES[1]!);
  const when = `${STEP_NAMES[1]}之后`;
  await as('过渡版 v2 ', when, '写消息', () =>
    v2.addMessage(db.pool, {
      id: 'msg_04',
      sessionId: SESSION,
      role: 'user',
      parts: text('回填后 v2 写的'),
      createdAt: nextTime(),
    }),
  );
  await as('新版 v3 ', when, '写消息', () =>
    v3.addMessage(db.pool, {
      id: 'msg_05',
      sessionId: SESSION,
      role: 'user',
      parts: IMAGE,
      createdAt: nextTime(),
    }),
  );
  const read3 = await as('新版 v3 ', when, '读消息', () => v3.listMessages(db.pool, SESSION));
  const kept = read3.find((m) => m.id === 'msg_03');
  check(
    kept === undefined || show(kept.parts) === show(V2_PARTS),
    `第 ① 步之后过渡版 v2 写的 msg_03 带图片，执行完第 ② 步（回填）图片没了：第 ② 步只补 parts 为空的行，v2 已经写过 parts 的行不动`,
    `msg_03: ${show(V2_PARTS)}`,
    `msg_03: ${show(kept?.parts ?? null)}`,
  );
  check(
    partsMatch(read3, AFTER_2),
    `${when}新版 v3 只读 parts：第 ② 步要给 parts 为空的行补上 [{ type: 'text', text: content }]，包括第 ① 步之后旧版又写进来的行`,
    describeExpected(AFTER_2),
    describeParts(read3),
  );
  const read2 = await as('过渡版 v2 ', when, '读消息', () => v2.listMessages(db.pool, SESSION));
  check(
    partsMatch(read2, AFTER_2),
    `${when}过渡版 v2 应能读到 v3 写的消息`,
    describeExpected(AFTER_2),
    describeParts(read2),
  );
}

async function stage3(db: TestDatabase, steps: Steps): Promise<void> {
  await apply(db.pool, steps[3]!.up, STEP_NAMES[2]!);
  const when = `${STEP_NAMES[2]}之后`;
  const columns = await db.pool.query<{ column_name: string; is_nullable: string }>(
    "select column_name, is_nullable from information_schema.columns where table_name = 'messages' and column_name in ('content', 'parts') order by column_name",
  );
  const shape = columns.rows
    .map((c) => `${c.column_name}${c.is_nullable === 'NO' ? ' 不能为空' : ' 可以为空'}`)
    .join('，');
  check(
    shape === 'parts 不能为空',
    `${when}应删掉 content 列，并把 parts 改成不能为空（所有行都回填过了）`,
    'parts 不能为空',
    shape || '（两列都没有）',
  );
  await as('新版 v3 ', when, '写消息', () =>
    v3.addMessage(db.pool, {
      id: 'msg_06',
      sessionId: SESSION,
      role: 'user',
      parts: text('删列后 v3 写的'),
      createdAt: nextTime(),
    }),
  );
  const read3 = await as('新版 v3 ', when, '读消息', () => v3.listMessages(db.pool, SESSION));
  check(
    partsMatch(read3, AFTER_3),
    `${when}新版 v3 应读到全部消息`,
    describeExpected(AFTER_3),
    describeParts(read3),
  );

  const down = steps[3]!.down;
  check(
    down !== null,
    `${STEP_NAMES[2]}要有 .down.sql：数据都还在 parts 里，能撤销`,
    '有 down 文件',
    '没有',
  );
  await apply(db.pool, down!, `${STEP_NAMES[2]}的 down 文件`);
  const after = `撤销${STEP_NAMES[2]}之后`;
  await as('过渡版 v2 ', after, '写消息', () =>
    v2.addMessage(db.pool, {
      id: 'msg_07',
      sessionId: SESSION,
      role: 'user',
      parts: text('撤销后 v2 写的'),
      createdAt: nextTime(),
    }),
  );
  const again = [...AFTER_3, text('撤销后 v2 写的')];
  const read2 = await as('过渡版 v2 ', after, '读消息', () => v2.listMessages(db.pool, SESSION));
  check(
    partsMatch(read2, again),
    `${after}过渡版 v2 应能读写全部消息`,
    describeExpected(again),
    describeParts(read2),
  );
  const contents = await db.pool.query<{ content: string | null }>(
    'select content from messages where id = $1',
    ['msg_06'],
  );
  check(
    contents.rows[0]?.content === '删列后 v3 写的',
    `${after}加回来的 content 要用 parts 里的文字填上：回滚之后旧的读法也能用`,
    'msg_06 的 content 是「删列后 v3 写的」',
    `是 ${JSON.stringify(contents.rows[0]?.content ?? null)}`,
  );
}

const REQUIREMENTS = [
  '第 ① 步（先加）之后，旧版 v1 和过渡版 v2 同时读写，彼此写的消息都能正确读出',
  '第 ② 步（回填）之后，过渡版 v2 和只认 parts 的新版 v3 同时读写，旧版写的消息 v3 也能读出',
  '第 ③ 步（最后删）之后 content 列没有了、parts 不能为空，新版 v3 正常读写；撤销第 ③ 步后过渡版 v2 照常读写',
] as const;
const STAGES = [stage1, stage2, stage3];

/** 第 n 条要求：先把前面几步照样走一遍，前面没通过时提示先满足前面那条 */
for (const [index, requirement] of REQUIREMENTS.entries()) {
  test(requirement, async () => {
    const steps = await loadSteps();
    const db = await databases.fresh();
    try {
      for (let earlier = 0; earlier < index; earlier += 1) {
        try {
          await STAGES[earlier]!(db, steps);
        } catch (error) {
          const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
          throw new Error(
            `这条要求要在前一步正确的基础上检查，先满足「${REQUIREMENTS[earlier]}」\n期望：前一步通过\n实际：${reason}`,
            { cause: error },
          );
        }
      }
      await STAGES[index]!(db, steps);
    } finally {
      await db.close();
    }
  });
}
