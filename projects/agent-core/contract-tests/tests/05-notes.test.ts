import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ofType, readUntilClosed } from '../src/harness/events.ts';
import {
  callTool,
  runUntil,
  saveNote,
  scenario,
  startForThisTest,
  useTarget,
} from '../src/harness/fixtures.ts';
import { describeStatuses } from '../src/harness/status.ts';
import { createTempDir, restartTestTimeout } from '../src/harness/target.ts';

const fixture = useTarget();
const paging = useTarget();

/** 只看某个任务保存的笔记：同一个实例上还有别的用例写入的。 */
async function notesOf(runId: string) {
  return (await fixture().api.allNotes()).filter((note) => note.run_id === runId);
}

describe('第 5 步 工具：笔记确实保存了', () => {
  it('批准后按 note_id 读到笔记，标题和内容是模型给的参数，列表里也有它', async () => {
    const api = fixture().api;
    const wanted = { title: '周会 👋', content: '第一行\n第二行「引号」' };
    const { run, noteId } = await saveNote(api, wanted);
    expect(run.status).toBe('completed');
    const note = await api.note(noteId);
    expect(note).toMatchObject({ ...wanted, id: noteId, run_id: run.id });
    expect(await notesOf(run.id)).toEqual([note]);
  });

  it('批准时改了参数：保存的是改过的内容，不是模型给的', async () => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(
      api,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    const replacement = { title: '改过的标题', content: '改过的内容' };
    await api.approve(run.id, events.at(-1)!.data.call_id!, replacement);
    const rest = await readUntilClosed(stream);
    const noteId = ofType(rest, 'tool.completed')[0]?.data.result?.note_id;
    expect(await api.note(String(noteId))).toMatchObject(replacement);
    expect(await notesOf(run.id)).toHaveLength(1);
  });

  it('等待确认、参数校验失败（422）、拒绝之后都没有笔记', async () => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(
      api,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    const callId = events.at(-1)!.data.call_id!;
    expect(await notesOf(run.id), '还没有批准时不应保存').toEqual([]);
    await api.expectError(
      422,
      'invalid_tool_arguments',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      { body: { decision: 'approve', arguments: { title: '标题', content: '内容', extra: 1 } } },
    );
    expect(await notesOf(run.id), '参数校验失败时不应保存').toEqual([]);
    await api.reject(run.id, callId);
    await readUntilClosed(stream);
    expect(await notesOf(run.id), '拒绝后不应保存').toEqual([]);
  });

  it('12 个相同的批准同时到达：都返回 200，工具只执行一次，只有一条笔记', async () => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(
      api,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    const callId = events.at(-1)!.data.call_id!;
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => api.decide(run.id, callId, { decision: 'approve' })),
    );
    expect(
      responses.map((response) => response.status),
      describeStatuses(responses, [200], '相同的决定重复提交都应返回 200'),
    ).toEqual(Array.from({ length: 12 }, () => 200));
    const rest = await readUntilClosed(stream);
    expect(ofType(rest, 'tool.approval_resolved')).toHaveLength(1);
    expect(ofType(rest, 'tool.completed')).toHaveLength(1);
    expect(await notesOf(run.id)).toHaveLength(1);
  });

  it.each([
    ['标题 100 个字符、内容 2000 个字符', { title: '题'.repeat(100), content: '😀'.repeat(2000) }],
    ['标题和内容各 1 个字符', { title: 'a', content: 'b' }],
  ])('参数长度在边界上（%s）时可以保存，内容一个字符不少', async (_, wanted) => {
    const { noteId } = await saveNote(fixture().api, wanted);
    expect(await fixture().api.note(noteId)).toMatchObject(wanted);
  });

  it.each([
    ['标题超过 100 个字符', { title: '题'.repeat(101), content: '内容' }],
    ['内容超过 2000 个字符', { title: '标题', content: '字'.repeat(2001) }],
    ['缺少内容', { title: '标题' }],
    ['多出字段', { title: '标题', content: '内容', tag: 'x' }],
  ])('模型给的参数不符合 Schema（%s）：不请求确认，直接 tool.failed', async (_, args) => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(api, callTool('save_note', args), 'tool.failed');
    stream.close();
    expect(events.at(-1)?.data.error?.code).toBe('invalid_tool_arguments');
    expect(ofType(events, 'tool.approval_required')).toHaveLength(0);
    expect(await notesOf(run.id)).toEqual([]);
  });

  it(
    '重启后笔记仍可读取，内容不变',
    async ({ onTestFinished }) => {
      const dbPath = join(createTempDir(), 'agent-core.db');
      const first = await startForThisTest(onTestFinished, { dbPath });
      const { noteId } = await saveNote(first.api, { title: '重启', content: '重启前保存' });
      const note = await first.api.note(noteId);
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await second.api.note(noteId)).toEqual(note);
      expect(await second.api.allNotes()).toEqual([note]);
    },
    restartTestTimeout(),
  );
});

describe('第 5 步 工具：笔记列表分页', () => {
  it('按写入顺序排列；next_after 是本页最后一条，最后一页为 null；翻页途中写入新笔记不重不漏', async () => {
    const api = paging().api;
    const save = async (title: string) =>
      (await saveNote(api, { title, content: `${title}的内容` })).noteId;
    const ids: string[] = [];
    for (let index = 1; index <= 5; index += 1) ids.push(await save(`笔记 ${index}`));

    const first = await api.notePage('limit=2');
    expect(first.notes.map((note) => note.id)).toEqual(ids.slice(0, 2));
    expect(first.next_after).toBe(ids[1]);

    ids.push(await save('翻页途中写入'));
    const second = await api.notePage(`limit=2&after=${first.next_after}`);
    expect(second.notes.map((note) => note.id)).toEqual(ids.slice(2, 4));
    const third = await api.notePage(`limit=2&after=${second.next_after}`);
    expect(third.notes.map((note) => note.id)).toEqual(ids.slice(4, 6));
    expect(third.next_after, '正好取完时没有下一页').toBeNull();

    const past = await api.notePage(`after=${ids[5]}`);
    expect(past).toEqual({ notes: [], next_after: null });
    // 列表和单条读取给出同样的内容
    const all = await api.notePage();
    expect(all.next_after).toBeNull();
    expect(all.notes.map((note) => note.title)).toEqual([
      ...Array.from({ length: 5 }, (_, index) => `笔记 ${index + 1}`),
      '翻页途中写入',
    ]);
    expect(await api.note(ids[0]!)).toEqual(all.notes[0]);
  });

  it('不带 limit 时一页最多 50 条', async ({ onTestFinished }) => {
    const { api } = await startForThisTest(onTestFinished);
    // 规格只保证 4 个任务能同时执行，分批发起
    for (let saved = 0; saved < 51; saved += 4) {
      await Promise.all(
        Array.from({ length: Math.min(4, 51 - saved) }, (_, index) =>
          saveNote(api, { title: `第 ${saved + index} 条`, content: '内容' }),
        ),
      );
    }
    const page = await api.notePage();
    expect(page.notes).toHaveLength(50);
    expect(page.next_after).not.toBeNull();
    expect(await api.allNotes()).toHaveLength(51);
  });
});
