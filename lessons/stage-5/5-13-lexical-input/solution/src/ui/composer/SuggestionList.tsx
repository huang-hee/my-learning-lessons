import type { Choice, Menu } from './types.ts';

interface Props {
  id: string;
  menu: Menu | null;
  onChoose: (choice: Choice) => void;
}

export const optionId = (listId: string, index: number) => `${listId}-${index}`;

function describe({ status, choices }: Menu): string {
  if (status === 'loading') return '正在查找…';
  if (status === 'failed') return '没有查到，按 Esc 关闭，或者改几个字再试。';
  return choices.length ? `${choices.length} 条建议，用上下键选择` : '没有匹配的结果';
}

export function SuggestionList({ id, menu, onChoose }: Props) {
  return (
    <div className="suggestions" hidden={!menu}>
      <ul id={id} role="listbox" aria-label="输入建议">
        {menu?.choices.map((choice, index) => (
          <li
            key={choice.id}
            id={optionId(id, index)}
            role="option"
            aria-selected={index === menu.index}
            // 点建议时不让编辑器失去焦点，否则光标和菜单都没了
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(choice)}
          >
            <strong>{choice.label}</strong>
            <span>{choice.detail}</span>
          </li>
        ))}
      </ul>
      <p role="status">{menu && describe(menu)}</p>
    </div>
  );
}
