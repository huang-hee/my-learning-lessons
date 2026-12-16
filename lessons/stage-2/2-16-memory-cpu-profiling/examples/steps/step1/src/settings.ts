// 模型设置：管理员在后台改了温度，正在生成的回复要立刻用上新值。这个文件是现成的，练习里不用改。
import { EventEmitter } from 'node:events';

export interface ModelSettings {
  model: string;
  temperature: number;
}

let current: ModelSettings = { model: 'fake-model', temperature: 0.7 };

/** 设置改了就发一次 change 事件，参数是新的设置 */
export const settings = new EventEmitter<{ change: [ModelSettings] }>();

export function currentSettings(): ModelSettings {
  return current;
}

export function updateSettings(next: ModelSettings): void {
  current = next;
  settings.emit('change', next);
}
