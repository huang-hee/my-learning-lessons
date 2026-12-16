import { useState } from 'react';

// region question
interface Message {
  id: string;
  read: boolean;
}

export function UnreadBadge({ messages }: { messages: Message[] }) {
  const [unread] = useState(messages.filter((message) => !message.read).length);
  return <span>{unread}</span>;
}
// endregion question
