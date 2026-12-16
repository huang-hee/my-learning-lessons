// 生成一轮回复：边生成边交给调用方；生成期间管理员改了设置，后面的段落立刻用新设置。

// region imports
import type { ChatModel } from './fake-model.ts';
import { currentSettings, settings, type ModelSettings } from './settings.ts';
// endregion imports

// region turn-state
/** 一轮回复的状态：生成完以后整段存进数据库 */
export class TurnState {
  readonly sessionId: string;
  readonly chunks: string[] = [];
  settings: ModelSettings;

  constructor(sessionId: string, initial: ModelSettings) {
    this.sessionId = sessionId;
    this.settings = initial;
  }

  text(): string {
    return this.chunks.join('');
  }
}
// endregion turn-state

// region stream
export async function* streamReply(
  sessionId: string,
  prompt: string,
  model: ChatModel,
): AsyncGenerator<string, TurnState> {
  const turn = new TurnState(sessionId, currentSettings());
  // 设置一改，这一轮后面的段落就用新设置
  const onChange = (next: ModelSettings) => {
    turn.settings = next;
  };
  settings.on('change', onChange);
  try {
    for await (const chunk of model(prompt, () => turn.settings)) {
      turn.chunks.push(chunk);
      yield chunk;
    }
    return turn;
  } finally {
    // 正常结束、模型出错、调用方提前不读了（客户端断开）都会走到这里
    settings.off('change', onChange);
  }
}
// endregion stream
