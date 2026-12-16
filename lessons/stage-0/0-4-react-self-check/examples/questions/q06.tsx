import { useEffect } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
export function ChatRoom({ roomId }: { roomId: string }) {
  useEffect(() => {
    trace(`连接 ${roomId}`);
    return () => trace(`断开 ${roomId}`);
  }, [roomId]);
  return <h2>{roomId}</h2>;
}
// endregion question
