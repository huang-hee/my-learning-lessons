import { createEditing, type Editing } from './editing.ts';
import { createSaving, type Saving } from './saving.ts';
import { createStore, type ReadonlyStore } from './store.ts';

export type FlowState = Editing & Saving;

// 一个 store，动作按用途分在两个文件里：editing.ts 改图，saving.ts 打开和保存。
// 类型上不交出 setState：外面只能用动作改图
export const flowStore: ReadonlyStore<FlowState> = createStore<FlowState>((set, get) => ({
  ...createEditing(set, get),
  ...createSaving(set, get),
}));
