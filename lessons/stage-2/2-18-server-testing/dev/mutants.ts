/**
 * 判题用的错误实现：在参考答案的会话服务上各改一处，每一种对应一个真实会犯的错误。
 * 学习者的测试在正确实现上全部通过、换上某个错误实现后有测试失败，才算「能发现」这种错误。
 */

export type ImplementationFile =
  'http/routes.ts' | 'session-service.ts' | 'error-handler.ts' | 'pg-store.ts';

export interface Mutant {
  id: string;
  /** 判题说明里的说法 */
  bug: string;
  /** 这种错误会让用户或前端看到什么 */
  symptom: string;
  /** 想发现它，测试要检查什么（不给代码，只指方向） */
  hint: string;
  /** 相对 src/ 的路径 */
  file: ImplementationFile;
  /** 在参考答案上做的替换，每一处原文都必须恰好出现一次 */
  patches: readonly (readonly [from: string, to: string])[];
}

// region mutants
export const MUTANTS: readonly Mutant[] = [
  {
    id: 'page-skips-one',
    bug: '翻页时漏掉一个会话',
    symptom: '列表往下翻，每翻一页就少一个会话，用户以为数据丢了',
    hint: '建的会话要比一页多，用 next_cursor 一页页翻到底，检查每个会话都出现了、只出现一次',
    file: 'session-service.ts',
    // 下一页的游标取成了「多取的那一条」，而不是这一页的最后一条
    patches: [['const last = sessions.at(-1);', 'const last = rows.at(-1);']],
  },
  {
    id: 'reads-others',
    bug: '能读到别人的会话',
    symptom: '换个会话编号，就能看到、甚至往别人的会话里写消息',
    hint: '用一个用户建会话，换另一个用户去读它，检查报的是 not_found（404）',
    file: 'session-service.ts',
    patches: [
      ['if (session === null || session.ownerId !== ownerId) {', 'if (session === null) {'],
    ],
  },
  {
    id: 'no-rollback',
    bug: '事务没回滚',
    symptom: '额度用完时接口返回 429，那条消息却已经留在了库里',
    hint: '这个错误只在真的数据库上出现：让额度只够一条，再发第二条，检查库里只有一条',
    file: 'pg-store.ts',
    // 事务开在 tx 这条连接上，读写却发给了连接池：每条语句借到别的连接、各自提交，回滚管不到
    patches: [['work(createPgTx(tx))', 'work(createPgTx(pool))']],
  },
  {
    id: 'duplicate-write',
    bug: '重复请求写了两次',
    symptom:
      '网络超时后前端带着同一个 Idempotency-Key 重发，会话里出现两条一样的消息、扣了两次额度',
    hint: '从 HTTP 接口用同一个 Idempotency-Key 发两次同样的消息，检查只写了一条、两次拿到同一条消息',
    file: 'http/routes.ts',
    // Node 把请求头名统一转成小写，用大写去读永远是 undefined，幂等形同虚设
    patches: [["request.headers['idempotency-key']", "request.headers['Idempotency-Key']"]],
  },
  {
    id: 'no-timezone',
    bug: '时间没带时区',
    symptom:
      '时间变成 2030-01-02T03:04:05 这样，没有结尾的 Z；浏览器的 new Date() 把它当成本地时间，东八区的用户看到的时间差了 8 小时',
    hint: '这个错误只在数据库那一侧出现：写入一个已知的时间，从数据库读回来，和写进去的逐字比较',
    file: 'pg-store.ts',
    // 想去掉毫秒，把结尾表示 UTC 的 Z 一起切掉了
    patches: [['return value.toISOString();', 'return value.toISOString().slice(0, 19);']],
  },
  {
    id: 'field-renamed',
    bug: '字段改名',
    symptom:
      '会话的 created_at 变成了 createdAt，前端读到 undefined，列表上的时间全部显示成 Invalid Date',
    hint: '会话的响应体要对着规格里的 JSON Schema 检查，必须有的字段一个不少、没写的字段不能多',
    file: 'http/routes.ts',
    patches: [['    created_at: session.createdAt,', '    createdAt: session.createdAt,']],
  },
  {
    id: 'status-changed',
    bug: '状态码改变',
    symptom: '新建会话返回 200 而不是 201，前端按 201 判断「新建成功」的地方全部走错',
    hint: '新建会话的状态码要和规格里写的一致',
    file: 'http/routes.ts',
    patches: [['return reply.code(201).send({ session:', 'return reply.code(200).send({ session:']],
  },
  {
    id: 'error-format',
    bug: '错误格式变了',
    symptom:
      '错误响应从 {"error":{"code","message"}} 变成 {"error":"…","code":"…"}，前端读 error.code 读不到，所有报错都显示成「未知错误」',
    hint: '出错的响应（401、404、400 都行）也要对着规格里的错误响应 Schema 检查',
    file: 'error-handler.ts',
    patches: [
      [
        'return { error: details === undefined ? { code, message } : { code, message, details } };',
        'return { error: message, code, ...(details === undefined ? {} : { details }) } as never;',
      ],
    ],
  },
];
// endregion mutants

/**
 * 判题要求和错误实现的对应：接口契约的三种错误合成一条，其余各一条。
 * 名字就是判题输出里的要求本身。
 */
export const MUTANT_GROUPS: readonly { name: string; ids: readonly string[] }[] = [
  { name: '能发现：翻页时漏掉一个会话', ids: ['page-skips-one'] },
  { name: '能发现：能读到别人的会话', ids: ['reads-others'] },
  { name: '能发现：事务没回滚', ids: ['no-rollback'] },
  { name: '能发现：重复请求写了两次', ids: ['duplicate-write'] },
  { name: '能发现：时间没带时区', ids: ['no-timezone'] },
  {
    name: '能发现接口契约被改坏：字段改名、状态码改变、错误格式变了',
    ids: ['field-renamed', 'status-changed', 'error-format'],
  },
];

/** 在参考答案的源码上应用替换；原文找不到或不唯一时抛错，说明参考答案改过、错误实现要跟着改 */
export function applyPatches(source: string, mutant: Mutant): string {
  let result = source;
  for (const [from, to] of mutant.patches) {
    const count = result.split(from).length - 1;
    if (count !== 1) {
      throw new Error(
        `错误实现「${mutant.id}」的替换原文在 ${mutant.file} 里出现了 ${count} 次，应为 1 次：${from}`,
      );
    }
    result = result.replace(from, to);
  }
  return result;
}
