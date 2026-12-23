import type { Choice, LoadChoices } from '../ui/composer/types.ts';
import { documents } from './documents.ts';

export interface CommandContext {
  sessions: readonly { id: string; name: string }[];
  switchTo: (sessionId: string) => void;
  clear: () => void;
}

const matches = (text: string, keyword: string) =>
  text.toLowerCase().includes(keyword.toLowerCase());

const text = (id: string, label: string, detail: string, content: string): Choice => ({
  id,
  label,
  detail,
  effect: { type: 'text', text: content },
});

const templates = [
  text('check', '核对住宿标准', '插入提问模板', '请核对每晚住宿上限，并给出制度出处。'),
  text('draft', '起草差旅通知', '插入通知模板', '根据差旅制度起草一条住宿报销通知。'),
];

// #region commands
function commandNames(context: CommandContext): Choice[] {
  void context;
  // 第四步：加上「标准」「切换」「清空」
  return templates;
}

function commandArguments(
  name: string,
  keyword: string,
  context: CommandContext,
): Choice[] | LoadChoices {
  void name;
  void keyword;
  void context;
  // 第四步：返回这个命令的参数建议
  return [];
}
// #endregion commands

// #region suggest
export function suggest(term: string, context: CommandContext): Choice[] | LoadChoices {
  if (term.startsWith('@'))
    return documents
      .filter(({ label }) => matches(label, term.slice(1)))
      .map((document) => ({
        id: document.id,
        label: document.label,
        detail: document.detail,
        effect: { type: 'reference', reference: document },
      }));
  const [name = '', keyword] = term.slice(1).split(' ');
  if (keyword !== undefined) return commandArguments(name, keyword, context);
  return commandNames(context).filter(({ label }) => matches(label, name));
}
// #endregion suggest
