import type { Choice, LoadChoices } from '../ui/composer/types.ts';
import { documents } from './documents.ts';
import { searchCityLimits } from './gateway.ts';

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
/** 带参数的命令先补全成「/名字 」，菜单跟着变成参数的建议 */
const withArgument = (name: string, detail: string) => text(name, name, detail, `/${name} `);

function commandNames(context: CommandContext): Choice[] {
  return [
    ...templates,
    withArgument('标准', '按城市查住宿上限'),
    withArgument('切换', '打开另一个会话'),
    {
      id: '清空',
      label: '清空',
      detail: '清空这份草稿，可以撤销',
      effect: { type: 'run', run: context.clear },
    },
  ];
}

function commandArguments(
  name: string,
  keyword: string,
  context: CommandContext,
): Choice[] | LoadChoices {
  if (name === '切换')
    return context.sessions
      .filter((session) => matches(session.name, keyword))
      .map(({ id, name: label }) => ({
        id,
        label,
        detail: '打开这个会话',
        effect: { type: 'run', run: () => context.switchTo(id) },
      }));
  if (name === '标准')
    return async (signal) =>
      (await searchCityLimits(keyword, signal)).map(({ city, nightlyLimitYuan }) =>
        text(
          city,
          city,
          `每晚 ${nightlyLimitYuan} 元`,
          `${city}的住宿上限是每晚 ${nightlyLimitYuan} 元。`,
        ),
      );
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
