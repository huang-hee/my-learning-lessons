/* eslint-disable @typescript-eslint/require-await -- 判题的仓储放在内存里，没有要等的事 */
// 判题自带的仓储、时钟和编号：服务换上它们也要照常工作。
import type {
  ContractMessage,
  ContractRepository,
  ContractSession,
} from './session-repository.contract.ts';

export interface JudgeRepository extends ContractRepository {
  readonly calls: string[];
  readonly sessions: Map<string, ContractSession>;
}

export function createJudgeRepository(): JudgeRepository {
  const sessions = new Map<string, ContractSession>();
  const messages: ContractMessage[] = [];
  const calls: string[] = [];
  const order = (a: ContractSession, b: ContractSession) =>
    a.updatedAt !== b.updatedAt ? (a.updatedAt < b.updatedAt ? 1 : -1) : a.id < b.id ? 1 : -1;
  return {
    calls,
    sessions,
    async create(session) {
      calls.push('create');
      if (sessions.has(session.id)) throw new Error('编号已存在');
      sessions.set(session.id, { ...session });
    },
    async get(id) {
      calls.push('get');
      const found = sessions.get(id);
      return found === undefined ? null : { ...found };
    },
    async listByOwner(ownerId, { limit, before }) {
      calls.push('listByOwner');
      const cursor =
        before === undefined
          ? null
          : (JSON.parse(Buffer.from(before, 'base64url').toString()) as { u: string; i: string });
      return [...sessions.values()]
        .filter((s) => s.ownerId === ownerId)
        .sort(order)
        .filter(
          (s) =>
            cursor === null ||
            s.updatedAt < cursor.u ||
            (s.updatedAt === cursor.u && s.id < cursor.i),
        )
        .slice(0, limit)
        .map((s) => ({ ...s }));
    },
    async rename(id, title, updatedAt) {
      calls.push('rename');
      const found = sessions.get(id);
      if (found === undefined) return false;
      sessions.set(id, { ...found, title, updatedAt });
      return true;
    },
    async addMessage(message) {
      calls.push('addMessage');
      if (!sessions.has(message.sessionId)) throw new Error('会话不存在');
      messages.push({ ...message });
    },
    async listMessages(sessionId) {
      calls.push('listMessages');
      return messages.filter((m) => m.sessionId === sessionId).map((m) => ({ ...m }));
    },
  };
}

/** 固定的时钟：每次调用往后走 1 秒，从 2031-05-06T07:08:09.000Z 开始 */
export function judgeClock(): { now: () => Date; times: string[] } {
  let tick = 0;
  const times: string[] = [];
  return {
    times,
    now: () => {
      const date = new Date(Date.UTC(2031, 4, 6, 7, 8, 9) + tick * 1000);
      tick += 1;
      times.push(date.toISOString());
      return date;
    },
  };
}

/** 固定的编号：ses_judge_1、msg_judge_2…… */
export function judgeIds(): (prefix: 'ses' | 'msg') => string {
  let n = 0;
  return (prefix) => {
    n += 1;
    return `${prefix}_judge_${n}`;
  };
}

export type ServiceFactory = (deps: {
  repository: ContractRepository;
  now: () => Date;
  newId: (prefix: 'ses' | 'msg') => string;
}) => {
  create(ownerId: string, title: string): Promise<ContractSession>;
};
