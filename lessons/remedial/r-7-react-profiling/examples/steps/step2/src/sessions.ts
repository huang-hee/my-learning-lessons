export interface Session {
  id: string;
  title: string;
  /** 最后一条消息的摘要 */
  preview: string;
  unread: number;
  /** 最后一条消息的时间（毫秒时间戳） */
  updatedAt: number;
}

const TOPICS = [
  '周报整理',
  '接口联调',
  '部署脚本',
  '需求评审',
  '日志排查',
  '数据迁移',
  '提示词调优',
];
const PREVIEWS = [
  '好的，我先把要点列出来。',
  '这个报错来自上游服务的超时。',
  '可以，先在测试环境跑一遍。',
  '第三条需要再确认一下口径。',
  '已经生成了，请看附件。',
];
/** 固定的起点，数据每次生成都一样，判题和截图才稳定 */
const BASE_TIME = Date.UTC(2026, 0, 5, 9, 0);

/** 生成 count 个会话。同样的 count 每次得到同样的数据：每 3 个会话里有 1 个带未读。 */
export function createSessions(count: number): Session[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    return {
      id: `s-${n}`,
      title: `会话 ${n}：${TOPICS[index % TOPICS.length]}`,
      preview: PREVIEWS[index % PREVIEWS.length]!,
      unread: n % 3 === 0 ? (n % 5) + 1 : 0,
      updatedAt: BASE_TIME - index * 7 * 60_000,
    };
  });
}

let created = 0;

/** 新建一个会话。在事件处理函数里调用：它每次生成新的 id 和时间，不能放进渲染过程或 updater 里。 */
export function createSession(title: string): Session {
  created += 1;
  return { id: `new-${created}`, title, preview: '还没有消息', unread: 0, updatedAt: Date.now() };
}
