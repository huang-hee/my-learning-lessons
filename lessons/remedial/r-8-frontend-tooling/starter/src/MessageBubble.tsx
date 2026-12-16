import { useId } from 'react';

export interface MessageBubbleProps {
  role: 'user' | 'assistant';
  text: string;
}

/** 一条消息：角色名和正文。角色名同时作为整条消息的无障碍名称。 */
export function MessageBubble({ role, text }: MessageBubbleProps) {
  const labelId = useId();
  return (
    <article className={`mll-bubble mll-bubble--${role}`} aria-labelledby={labelId}>
      <span id={labelId} className="mll-bubble__role">
        {role === 'user' ? '你' : '助手'}
      </span>
      <p className="mll-bubble__text">{text}</p>
    </article>
  );
}
