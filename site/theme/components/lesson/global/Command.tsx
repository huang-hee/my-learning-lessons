import { Icon } from '../../../icons/Icon.tsx';
import { CopyButton } from '../CopyButton.tsx';
import '../code.css';
import '../authoring.css';

export interface CommandProps {
  /** 一行终端命令，不写提示符（$）；复制的就是这段文字 */
  command: string;
  /** 命令上方的标题，如「开始练习」 */
  title?: string;
  /** 序号，显示为「1. 开始练习」；练习一节按「开始 → 判题 → 看参考答案」编号 */
  step?: number;
}

/**
 * 命令块。课文里直接写：
 * <Command step={1} title="开始练习" command="pnpm lesson start 1.7" />
 */
export default function Command({ command, title, step }: CommandProps) {
  const heading = title ? (step === undefined ? title : `${step}. ${title}`) : undefined;
  return (
    <div className="mll-command">
      {heading && <p className="mll-command__title">{heading}</p>}
      <div className="mll-command__block">
        <Icon name="terminal" className="mll-command__icon" />
        <code className="mll-command__text">{command}</code>
        <CopyButton
          getText={() => command}
          label={heading ? `复制命令：${heading}` : `复制命令：${command}`}
        />
      </div>
    </div>
  );
}
