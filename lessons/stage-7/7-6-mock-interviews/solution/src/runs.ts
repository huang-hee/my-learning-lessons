/** 示例用的假服务端：记着每次运行的事件，能从任意一条之后补发。这个文件不用改。 */
import type { Connection, RunEvent } from './run-feed.ts';

interface Link {
  runId: string;
  onEvent: (event: RunEvent) => void;
}

export class FakeRuns {
  private readonly history = new Map<string, RunEvent[]>();
  private readonly links = new Set<Link>();
  private inFlight: (() => void)[] = [];

  /** 现在有几条连接。 */
  get connections(): number {
    return this.links.size;
  }

  connect = (runId: string, after: number, onEvent: (event: RunEvent) => void): Connection => {
    const link = { runId, onEvent };
    this.links.add(link);
    for (const event of this.eventsOf(runId).slice(after)) this.send(link, event);
    return { close: () => this.links.delete(link) };
  };

  /** 模型又写了一段。先放在路上，deliver() 时才送到。 */
  write(runId: string, text: string, last = false): void {
    const events = this.eventsOf(runId);
    const event = { seq: events.length + 1, text, last };
    events.push(event);
    for (const link of this.links) if (link.runId === runId) this.send(link, event);
  }

  /** 把路上的都送到，不管连接关了没有。 */
  deliver(): void {
    const arriving = this.inFlight;
    this.inFlight = [];
    for (const arrive of arriving) arrive();
  }

  private eventsOf(runId: string): RunEvent[] {
    const events = this.history.get(runId) ?? [];
    this.history.set(runId, events);
    return events;
  }

  private send(link: Link, event: RunEvent): void {
    this.inFlight.push(() => link.onEvent(event));
  }
}
