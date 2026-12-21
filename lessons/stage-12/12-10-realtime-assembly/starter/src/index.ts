export type RunTopic = `run:${string}`;
export type SessionTopic = `session:${string}`;
export type Topic = RunTopic | SessionTopic;

export type TopicEvent = {
  seq: number;
  event: string;
  at: string;
  data: Record<string, unknown>;
};

export type Frame =
  | { type: 'subscribed'; id: string; topic: Topic; last_seq: number }
  | ({ type: 'event'; id: string } & TopicEvent)
  | { type: 'resync_required'; id: string; last_seq: number };

type Sink = {
  writable: () => boolean;
  send: (frame: Frame) => void;
};

type Options = {
  runBufferSize: number;
  readAfter: (topic: Topic, after: number) => readonly TopicEvent[];
};

type Subscription = {
  topic: Topic;
  cursor: number;
  replaying: boolean;
};

type Connection = {
  sink: Sink;
  subscriptions: Map<string, Subscription>;
};

type Channel = {
  latest: number;
  buffer: TopicEvent[];
};

export function createGateway(options: Options) {
  const connections = new Map<string, Connection>();
  const channels = new Map<Topic, Channel>();

  function channelFor(topic: Topic): Channel {
    const existing = channels.get(topic);
    if (existing !== undefined) return existing;
    const channel: Channel = { latest: 0, buffer: [] };
    channels.set(topic, channel);
    return channel;
  }

  function open(connectionId: string, sink: Sink): void {
    connections.set(connectionId, { sink, subscriptions: new Map() });
  }

  function close(connectionId: string): void {
    connections.delete(connectionId);
  }

  function deliver(
    connection: Connection,
    id: string,
    subscription: Subscription,
    event: TopicEvent,
  ): void {
    connection.sink.send({ type: 'event', id, ...event });
    subscription.cursor = event.seq;
  }

  // region pump
  function pump(connection: Connection, id: string, subscription: Subscription): void {
    // TODO：读取游标之后的事件并逐条发送。
    const channel = channelFor(subscription.topic);
    void [connection, id, channel, deliver];
  }
  // endregion pump

  // region subscribe
  function subscribe(connectionId: string, id: string, topic: Topic, lastSeq = 0): boolean {
    // TODO：登记订阅，确认后补发。
    void [connectionId, id, topic, lastSeq];
    return false;
  }

  function unsubscribe(connectionId: string, id: string): boolean {
    // TODO：只移除当前连接下指定的订阅。
    void [connectionId, id];
    return false;
  }
  // endregion subscribe

  // region append
  function append(topic: Topic, event: TopicEvent): void {
    // TODO：记录事件，通知订阅了这个主题的订阅者。
    void [topic, event, pump];
  }
  // endregion append

  // region receive
  function receive(topic: Topic, event: TopicEvent): void {
    // TODO：先保住事件的序号连续性。
    void [topic, event, append, options];
  }

  function reconnectRun(topic: RunTopic): void {
    // TODO：从网关收到的最后序号重新读取任务事件。
    void topic;
  }
  // endregion receive

  // region drain
  function drain(connectionId: string): void {
    // TODO：只恢复这一条连接的订阅。
    void connectionId;
  }
  // endregion drain

  // region redis
  function reconnectSessions(): void {
    // TODO：只恢复本机正在订阅的会话主题。
  }
  // endregion redis

  return { open, close, subscribe, unsubscribe, receive, reconnectRun, drain, reconnectSessions };
}
