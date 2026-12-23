import type { RunViewPolicy, SaveStep } from './schema.ts';

/**
 * 两个小模拟器，不用改。它们照 design.ts 里写的恢复步骤一步步走，
 * 把每一步发生了什么、最后留下什么问题说出来。
 */

type Content = Record<string, string>;

export interface SaveSituation {
  title: string;
  /** 我改了哪些节点 */
  mine: Content;
  /** 同事改了哪些节点，已经存成新版本 */
  theirs: Content;
  /** 我的这次保存其实已经写进服务端，只是没收到响应 */
  arrived: boolean;
  /** 恢复途中，同事又存了一次 */
  later?: Content;
}

export interface Playback {
  /** 每一步发生了什么 */
  log: string[];
  /** 走完之后还有什么问题，空数组表示没有 */
  problems: string[];
}

const START: Content = { 读取制度: 'v1', 核对金额: '500 元', 起草通知: '草稿' };

export const CONFLICTS: SaveSituation[] = [
  {
    title: '两人改了不同的节点',
    mine: { 起草通知: '加上例外说明' },
    theirs: { 读取制度: 'v2' },
    arrived: false,
  },
  {
    title: '两人把同一个节点改成不同内容',
    mine: { 核对金额: '650 元' },
    theirs: { 核对金额: '710 元', 读取制度: 'v2' },
    arrived: false,
  },
  {
    title: '恢复途中同事又存了一次',
    mine: { 起草通知: '加上例外说明' },
    theirs: { 读取制度: 'v2' },
    arrived: false,
    later: { 核对金额: '650 元' },
  },
];

export const LOST_REPLIES: SaveSituation[] = [
  { title: '其实已经写入', mine: { 核对金额: '650 元' }, theirs: {}, arrived: true },
  {
    title: '其实没有写入，重存时同事刚好先存了一版',
    mine: { 核对金额: '650 元' },
    theirs: {},
    arrived: false,
    later: { 读取制度: 'v2' },
  },
  {
    title: '已经写入，同事又在上面存了一版',
    mine: { 核对金额: '650 元' },
    theirs: { 读取制度: 'v2' },
    arrived: true,
  },
];

const MAX_ROUNDS = 3;
const show = (content: Content): string =>
  Object.entries(content)
    .map(([node, value]) => `${node}=${value}`)
    .join('，');

interface Snapshot {
  version: number;
  content: Content;
}

/** 照恢复步骤保存一次，返回经过和遗留的问题 */
export function playSave(steps: readonly SaveStep[], situation: SaveSituation): Playback {
  const server: Snapshot = { version: 8, content: { ...START } };
  let base: Snapshot = { version: 8, content: { ...START } };
  let draft: Content = { ...START, ...situation.mine };
  if (situation.arrived) Object.assign(server, { version: 9, content: { ...draft } });
  if (Object.keys(situation.theirs).length > 0) {
    server.version += 1;
    server.content = { ...server.content, ...situation.theirs };
  }

  const log: string[] = [];
  const problems: string[] = [];
  let known: Snapshot | undefined;
  let undecided: string[] = [];
  const decided = new Set<string>();
  let later = situation.later;
  let tookRemote = false;
  let gaveUp = true;

  /** 不同节点的改动合到一起，返回两边改得不一样的节点 */
  const merge = (theirs: Snapshot): string[] => {
    const clashes: string[] = [];
    const next: Content = {};
    for (const node of new Set([...Object.keys(draft), ...Object.keys(theirs.content)])) {
      const [from, mine, other] = [base.content[node], draft[node], theirs.content[node]];
      const chosen = mine === from ? other : mine;
      if (mine !== from && other !== from && mine !== other) clashes.push(node);
      if (chosen !== undefined) next[node] = chosen;
    }
    draft = next;
    base = { version: theirs.version, content: { ...theirs.content } };
    return clashes;
  };
  const dirty = (): boolean => show(draft) !== show(base.content);
  const write = (): void => {
    server.version += 1;
    server.content = { ...draft };
    base = { version: server.version, content: { ...draft } };
  };

  rounds: for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    for (const step of steps) {
      if (step === 'read-latest') {
        known = { version: server.version, content: { ...server.content } };
        log.push(`读到服务端第 ${known.version} 版：${show(known.content)}`);
      } else if (step === 'compare' || step === 'ask-user') {
        if (known === undefined) {
          problems.push(
            step === 'compare'
              ? '还没读服务端的版本就开始比较，没有可比的对象'
              : '还没读服务端的版本就去问人，他只看得到自己的内容',
          );
          break rounds;
        }
        undecided = [...new Set([...undecided, ...merge(known)])];
        if (step === 'compare') {
          log.push(
            undecided.length === 0
              ? `三份对得上：${show(draft)}`
              : `「${undecided.join('、')}」两边改得不一样，留着待定`,
          );
        } else {
          for (const node of undecided) decided.add(node);
          log.push(
            undecided.length === 0 ? '没有要人决定的' : `由人决定「${undecided.join('、')}」`,
          );
          undecided = [];
        }
      } else if (step === 'put-if-match' || step === 'put-force') {
        if (!dirty()) {
          log.push(`服务端第 ${base.version} 版已经有我的改动，不用再存`);
          continue;
        }
        if (undecided.length > 0) {
          problems.push(`「${undecided.join('、')}」两边改得不一样，没有人看过就保存了`);
          break rounds;
        }
        if (later !== undefined) {
          server.version += 1;
          server.content = { ...server.content, ...later };
          log.push(`这时同事又存了第 ${server.version} 版`);
          later = undefined;
        }
        if (step === 'put-if-match' && base.version !== server.version) {
          log.push(`带第 ${base.version} 版保存，服务端已是第 ${server.version} 版，被拒绝`);
          continue rounds;
        }
        write();
        log.push(`存成第 ${server.version} 版：${show(server.content)}`);
      } else if (step === 'take-remote') {
        if (known === undefined) {
          problems.push('还没读服务端的版本，没有内容可以换');
          break rounds;
        }
        base = { version: known.version, content: { ...known.content } };
        draft = { ...known.content };
        undecided = [];
        tookRemote = true;
        log.push('丢掉本地草稿，换成服务端的内容');
      } else {
        problems.push(`不认识的动作「${String(step)}」`);
        break rounds;
      }
    }
    gaveUp = false;
    break;
  }

  if (gaveUp && problems.length === 0) {
    problems.push(`连着 ${MAX_ROUNDS} 次都被拒绝，页面停在「保存失败」`);
  }
  if (problems.length === 0 && dirty() && show(server.content) === show(draft)) {
    problems.push('改动其实已经在服务端，页面却一直说没有保存成功');
  }
  const asked = (node: string): boolean => decided.has(node);
  for (const [node, value] of Object.entries(situation.mine)) {
    if (server.content[node] === value || asked(node)) continue;
    const kept = !tookRemote && draft[node] === value;
    problems.push(
      kept
        ? `我改的「${node}」没有存进服务端，还停在这台电脑上`
        : `我改的「${node}」丢了，服务端是「${server.content[node] ?? '空'}」`,
    );
  }
  for (const [node, value] of Object.entries({ ...situation.theirs, ...situation.later })) {
    if (server.content[node] === value || asked(node)) continue;
    problems.push(`同事改的「${node}」被盖掉了，服务端是「${server.content[node] ?? '空'}」`);
  }
  return { log, problems: [...new Set(problems)] };
}

interface RunEvent {
  seq: number;
  node?: string;
  state: 'started' | 'succeeded' | 'run-succeeded';
}

/** 服务端存下的一次运行：核对金额失败重试过一次，所以开始了两次 */
export const RUN_LOG: RunEvent[] = [
  { seq: 1, node: '读取制度', state: 'started' },
  { seq: 2, node: '读取制度', state: 'succeeded' },
  { seq: 3, node: '核对金额', state: 'started' },
  { seq: 4, node: '核对金额', state: 'started' },
  { seq: 5, node: '核对金额', state: 'succeeded' },
  { seq: 6, state: 'run-succeeded' },
];

export interface RunSituation {
  title: string;
  /** 依次到达的序号，不在 RUN_LOG 里的当作结束之后迟到的事件 */
  arrives: number[];
  /** 服务端也拿不出来的序号 */
  lost?: number[];
}

export const RUNS: RunSituation[] = [
  { title: '第 2 条没到，第 3 条先到', arrives: [1, 3, 4, 5, 6] },
  { title: '重连以后第 3、4 条又来了一遍', arrives: [1, 2, 3, 4, 3, 4, 5, 6] },
  { title: '运行结束以后又来了一条', arrives: [1, 2, 3, 4, 5, 6, 7] },
  { title: '第 4 条服务端也拿不出来', arrives: [1, 2, 3, 5, 6], lost: [4] },
];

const STATE_NAMES: Record<string, string> = { started: '执行中', succeeded: '已完成' };
const LATE: RunEvent = { seq: 7, node: '核对金额', state: 'started' };

/** 照处理规则把事件送进画布，返回经过和遗留的问题 */
export function playRun(policy: RunViewPolicy, situation: RunSituation): Playback {
  const log: string[] = [];
  const problems: string[] = [];
  const starts = new Map<string, number>();
  const states = new Map<string, string>();
  let applied = 0;
  let received = 0;
  let ended = false;
  let stuck = false;

  const apply = (event: RunEvent): void => {
    if (ended && policy.afterEnd === 'ignore') {
      log.push(`第 ${event.seq} 条在结束之后才到，不改结论`);
      return;
    }
    if (ended && event.seq > applied) problems.push('运行已经结束，画布上的节点又变成执行中');
    if (event.state === 'started') starts.set(event.node!, (starts.get(event.node!) ?? 0) + 1);
    if (event.node !== undefined) states.set(event.node, event.state);
    else ended = true;
    applied = Math.max(applied, event.seq);
  };

  const refetch = (missing: number): void => {
    const from =
      policy.refetchFrom === 'start'
        ? 0
        : policy.refetchFrom === 'last-applied'
          ? applied
          : received;
    log.push(`缺第 ${missing} 条，从第 ${from} 条之后补取`);
    for (const event of RUN_LOG) {
      if (event.seq <= from) continue;
      if (situation.lost?.includes(event.seq) === true) {
        stuck = true;
        log.push(`第 ${event.seq} 条服务端也没有`);
        return;
      }
      accept(event, true);
    }
    if (applied < missing) problems.push(`第 ${missing} 条再也不会来了，补取的起点越过了它`);
  };

  function accept(event: RunEvent, refetched = false): void {
    if (stuck) return;
    if (event.seq <= applied) {
      if (policy.onRepeat === 'apply') apply(event);
      else log.push(`第 ${event.seq} 条已经算过，跳过`);
      return;
    }
    if (event.seq > applied + 1 && policy.onGap === 'stop-and-refetch') {
      if (refetched) return;
      received = Math.max(received, event.seq);
      refetch(applied + 1);
      return;
    }
    if (event.seq > applied + 1) log.push(`缺第 ${applied + 1} 条，当它没有`);
    received = Math.max(received, event.seq);
    apply(event);
  }

  for (const seq of situation.arrives) accept(RUN_LOG.find((event) => event.seq === seq) ?? LATE);

  if (stuck) {
    if (policy.neverFound === 'show-failed') problems.push('节点其实成功了，画布写着「失败」');
    if (policy.neverFound === 'keep-waiting') problems.push('画布一直转圈，没有说明缺了哪一条');
    if (policy.neverFound === 'show-unknown')
      log.push(`停在第 ${applied} 条，后面的写「状态未知」`);
    return { log, problems };
  }
  for (const node of ['读取制度', '核对金额']) {
    const count = RUN_LOG.filter(
      (event) => event.node === node && event.state === 'started',
    ).length;
    if (starts.get(node) !== count) {
      problems.push(`「${node}」显示执行了 ${starts.get(node) ?? 0} 次，实际 ${count} 次`);
    }
    if (
      states.get(node) !== 'succeeded' &&
      !problems.some((text) => text.startsWith('运行已经结束'))
    ) {
      const shown = STATE_NAMES[states.get(node) ?? ''] ?? '没有开始';
      problems.push(`「${node}」停在「${shown}」，实际已经成功`);
    }
  }
  if (situation.lost !== undefined) {
    problems.push(`第 ${situation.lost.join('、')} 条没有收到，画布却当作一切正常`);
  }
  return { log, problems: [...new Set(problems)] };
}
