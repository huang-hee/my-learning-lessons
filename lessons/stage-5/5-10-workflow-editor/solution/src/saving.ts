import { readDocument, writeDocument } from './document.ts';
import { clearDraft, FLOW, readDraft, writeDraft } from './draft.ts';
import type { FlowState } from './flowStore.ts';
import { emptyHistory, sameContent } from './history.ts';
import { findProblems } from './rules.ts';
import { loadFlow, saveFlow } from './server.ts';
import type { SetState } from './store.ts';
import type { Graph } from './workflow.ts';

export type Saving = {
  /** 现在的图是从服务端的哪一版改来的。0 是还没有打开 */
  revision: number;
  /** 那一版的内容。现在的图和它不一样，就是有没保存的改动 */
  saved: Graph;
  saving: boolean;
  /** 别人先保存了，服务端现在是第几版 */
  conflict: number | undefined;
  /** 最近一次写草稿成功了没有 */
  draftSaved: boolean;

  open: () => Promise<void>;
  save: () => Promise<void>;
  /** 冲突以后：换成对方的内容，可以撤销回自己的 */
  takeTheirs: () => Promise<void>;
  /** 冲突以后：用自己的内容盖掉对方的 */
  keepMine: () => Promise<void>;
  /** 有没保存的改动就写进草稿，没有就删掉草稿 */
  syncDraft: () => void;
};

export const isDirty = ({ saved, nodes, edges }: FlowState) =>
  !sameContent(saved, { nodes, edges });

export function createSaving(set: SetState<FlowState>, get: () => FlowState): Saving {
  /** 取服务端现在的版本。打不开时说明原因，返回 undefined */
  async function load(): Promise<{ revision: number; saved: Graph } | undefined> {
    const { revision, text } = await loadFlow(FLOW);
    const read = readDocument(text);
    if (read.ok) return { revision, saved: { nodes: read.nodes, edges: read.edges } };
    set({ message: `第 ${revision} 版打不开。${read.message}` });
    return undefined;
  }

  // #region send
  /** 把现在的图存到服务端。base 是说好要盖掉的那一版 */
  async function send(base: number) {
    const { nodes, edges, saving } = get();
    if (saving) return;
    const written = writeDocument(nodes, edges);
    if (!written.ok) return set({ message: `没有保存。${written.message}` });

    set({ saving: true, message: '正在保存。' });
    const result = await saveFlow(FLOW, written.text, base).catch(() => undefined);
    if (!result) set({ message: '没有保存成功，改动还在。请再试一次。' });
    else if (!result.ok) set({ conflict: result.revision, message: '没有保存，别人先保存过了。' });
    else {
      const { revision } = result;
      // 存下来的是发出去那一刻的图，等的时候可能又改了
      const saved: Graph = { nodes, edges };
      set({ saved, revision, conflict: undefined, message: `已保存为第 ${revision} 版。` });
    }
    set({ saving: false });
    get().syncDraft();
  }
  // #endregion send

  return {
    revision: 0,
    saved: { nodes: [], edges: [] },
    saving: false,
    conflict: undefined,
    draftSaved: true,

    // #region open
    open: async () => {
      const loaded = await load();
      if (!loaded) return;
      const { revision, saved } = loaded;
      const draft = readDraft();
      const found = draft !== undefined && draft !== 'unreadable' ? draft : undefined;
      const { nodes, edges } = found ?? saved;
      const base = found?.base ?? revision;
      let message = `已打开第 ${revision} 版。`;
      if (draft === 'unreadable') message += '本机的草稿打不开，原文另外存着。';
      if (found) message = '已接着上次没保存的草稿。';
      set({
        nodes,
        edges,
        saved,
        revision: base,
        conflict: base === revision ? undefined : revision,
        history: emptyHistory,
        problems: findProblems(nodes, edges),
        message,
      });
    },
    // #endregion open

    // #region save
    save: async () => {
      if (!isDirty(get())) return set({ message: '没有要保存的改动。' });
      await send(get().revision);
    },
    // #endregion save

    // #region conflict
    takeTheirs: async () => {
      const loaded = await load();
      if (!loaded) return;
      const { revision, saved } = loaded;
      get().change(saved, { message: `已换成第 ${revision} 版，撤销可以回到自己的内容。` });
      set({ saved, revision, conflict: undefined });
      get().syncDraft();
    },
    keepMine: async () => {
      const { conflict } = get();
      if (conflict !== undefined) await send(conflict);
    },
    // #endregion conflict

    // #region sync-draft
    syncDraft: () => {
      const { nodes, edges, revision } = get();
      if (isDirty(get())) return set({ draftSaved: writeDraft({ base: revision, nodes, edges }) });
      clearDraft();
      set({ draftSaved: true });
    },
    // #endregion sync-draft
  };
}
