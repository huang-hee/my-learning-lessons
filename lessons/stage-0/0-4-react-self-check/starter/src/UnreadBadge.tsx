import { useState } from 'react';

// 练习 3：新消息进来后，未读数不变
export interface Message {
  id: string;
  read: boolean;
}

export function UnreadBadge({ messages }: { messages: Message[] }) {
  const [unread] = useState(messages.filter((message) => !message.read).length);
  return <span className="badge">未读 {unread}</span>;
}
