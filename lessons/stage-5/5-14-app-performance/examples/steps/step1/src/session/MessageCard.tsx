// 一条消息。这个文件是现成的，练习里不用改。
import type { Message } from '../gateway/fake-gateway.ts';
import { useRenderLog } from '../ui/render-log.ts';

/** 只认粗体和行内代码。完整的 Markdown 见 1.8 */
function inline(line: string) {
  return line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) => {
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });
}

export function MessageCard({ message }: { message: Message }) {
  useRenderLog(`message:${message.id}`);
  return (
    <article className={`message ${message.role}`} data-message={message.id}>
      <h3>{message.role === 'user' ? '我' : '助手'}</h3>
      {message.text.split('\n').map((line, index) => (
        <p key={index}>{inline(line)}</p>
      ))}
    </article>
  );
}
