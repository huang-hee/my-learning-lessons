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
    const channel = channelFor(subscription.topic);
    const first = channel.latest - channel.buffer.length + 1;
    const next = subscription.cursor + 1;
    if (next > channel.latest) return;
    if (next < first && !subscription.replaying) {
      connection.subscriptions.delete(id);
      connection.sink.send({ type: 'resync_required', id, last_seq: subscription.cursor });
      return;
    }
    if (!connection.sink.writable()) return;

    const events =
      next < first ? options.readAfter(subscription.topic, subscription.cursor) : channel.buffer;
    for (const event of events) {
      if (event.seq <= subscription.cursor) continue;
      if (event.seq > channel.latest || event.seq !== subscription.cursor + 1) break;
      if (!connection.sink.writable()) break;
      deliver(connection, id, subscription, event);
    }
    if (subscription.cursor + 1 >= first) subscription.replaying = false;
  }
  // endregion pump

  // region subscribe
  function subscribe(connectionId: string, id: string, topic: Topic, lastSeq = 0): boolean {
    const connection = connections.get(connectionId);
    if (connection === undefined || connection.subscriptions.has(id)) return false;
    const channel = channelFor(topic);
    const first = channel.latest - channel.buffer.length + 1;
    const subscription = { topic, cursor: lastSeq, replaying: lastSeq + 1 < first };
    connection.subscriptions.set(id, subscription);
    connection.sink.send({ type: 'subscribed', id, topic, last_seq: lastSeq });
    pump(connection, id, subscription);
    return true;
  }

  function unsubscribe(connectionId: string, id: string): boolean {
    return connections.get(connectionId)?.subscriptions.delete(id) ?? false;
  }
  // endregion subscribe

  // region append
  function append(topic: Topic, event: TopicEvent): void {
    const channel = channelFor(topic);
    channel.latest = event.seq;
    channel.buffer.push(event);
    if (topic.startsWith('run:') && channel.buffer.length > options.runBufferSize) {
      channel.buffer.shift();
    }
    for (const connection of connections.values()) {
      for (const [id, subscription] of connection.subscriptions) {
        if (subscription.topic === topic) pump(connection, id, subscription);
      }
    }
  }
  // endregion append

  // region receive
  function catchUp(topic: Topic): void {
    const channel = channelFor(topic);
    for (const event of options.readAfter(topic, channel.latest)) {
      if (event.seq <= channel.latest) continue;
      if (event.seq !== channel.latest + 1) break;
      append(topic, event);
    }
  }

  function receive(topic: Topic, event: TopicEvent): void {
    const channel = channelFor(topic);
    if (event.seq > channel.latest + 1) catchUp(topic);
    if (event.seq === channel.latest + 1) append(topic, event);
  }

  function reconnectRun(topic: RunTopic): void {
    catchUp(topic);
  }
  // endregion receive

  // region drain
  function drain(connectionId: string): void {
    const connection = connections.get(connectionId);
    if (connection === undefined) return;
    for (const [id, subscription] of connection.subscriptions) {
      pump(connection, id, subscription);
    }
  }
  // endregion drain

  // region redis
  function reconnectSessions(): void {
    const topics = new Set<Topic>();
    for (const connection of connections.values()) {
      for (const { topic } of connection.subscriptions.values()) {
        if (topic.startsWith('session:')) topics.add(topic);
      }
    }
    for (const topic of topics) catchUp(topic);
  }
  // endregion redis

  return { open, close, subscribe, unsubscribe, receive, reconnectRun, drain, reconnectSessions };
}
