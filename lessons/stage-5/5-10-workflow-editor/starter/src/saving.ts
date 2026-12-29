import { readDocument } from './document.ts';
import { FLOW } from './draft.ts';
import type { FlowState } from './flowStore.ts';
import { emptyHistory, sameContent } from './history.ts';
import { findProblems } from './rules.ts';
import { loadFlow } from './server.ts';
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

  // 第 4 步：保存和「用我的覆盖」都要发请求，把相同的部分写在这里

  return {
    revision: 0,
    saved: { nodes: [], edges: [] },
    saving: false,
    conflict: undefined,
    draftSaved: true,

    // 第 4 步：有草稿就接着草稿改；草稿不是从最新一版改来的，就是冲突
    open: async () => {
      const loaded = await load();
      if (!loaded) return;
      const { revision, saved } = loaded;
      set({
        ...saved,
        saved,
        revision,
        history: emptyHistory,
        problems: findProblems(saved.nodes, saved.edges),
        message: `已打开第 ${revision} 版。`,
      });
    },

    // 第 4 步：用 get() 取现在的图
    save: () => {
      void get;
      return Promise.resolve();
    },

    // 第 4 步
    takeTheirs: () => Promise.resolve(),
    keepMine: () => Promise.resolve(),

    // 第 4 步
    syncDraft: () => {},
  };
}
