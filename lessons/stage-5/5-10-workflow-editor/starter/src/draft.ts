import { writeDocument } from './document.ts';
import { draftKey } from './draft-key.ts';
import type { Graph } from './workflow.ts';

// 真实项目里从登录信息和地址里来
const ACCOUNT = 'lin@example.com';
export const FLOW = 'travel-check';
const KEY = draftKey(ACCOUNT, 'flow', FLOW);

/** base 是从服务端的哪一版改来的 */
export type Draft = Graph & { base: number };

/** 这个页面打开时看到的，或者自己写下的那一份 */
let mine = localStorage.getItem(KEY);

/** 同一个浏览器的标签页共用这个键。放着的不是自己那一份，就是别的标签页还没保存的改动 */
function isTaken(): boolean {
  const now = localStorage.getItem(KEY);
  return now !== null && now !== mine;
}

/** 存不下来（空间满了、浏览器不让存、别的标签页占着）时返回 false */
export function writeDraft({ base, nodes, edges }: Draft): boolean {
  const written = writeDocument(nodes, edges);
  if (!written.ok) return false;
  try {
    if (isTaken()) return false;
    const raw = JSON.stringify({ base, text: written.text });
    localStorage.setItem(KEY, raw);
    mine = raw;
    return true;
  } catch {
    return false;
  }
}

/** 只删自己的 */
export function clearDraft() {
  if (!isTaken()) localStorage.removeItem(KEY);
}

/**
 * 没有草稿返回 undefined。
 * 第 4 步：读出草稿。打不开的换一个键另存，免得下次自动保存把它盖掉，返回 'unreadable'
 */
export function readDraft(): Draft | 'unreadable' | undefined {
  return undefined;
}
