// 练习 3：未读数跟着传进来的消息变
export interface Message {
  id: string;
  read: boolean;
}

export function UnreadBadge({ messages }: { messages: Message[] }) {
  const unread = messages.filter((message) => !message.read).length;
  return <span className="badge">未读 {unread}</span>;
}
