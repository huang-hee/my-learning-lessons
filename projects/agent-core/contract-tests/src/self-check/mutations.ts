/** 一处要植入的错误，以及必须因此失败的用例。 */
export interface Mutation {
  /** 植入到哪份实现的副本里。 */
  target: 'node' | 'python' | 'rust' | 'java';
  /** 错误的现象，写进 README 的表格。 */
  title: string;
  /** 每处改动的 find 必须在文件里恰好出现一次，实现改了代码、对不上时会报错。 */
  edits: { file: string; find: string; replace: string }[];
  /** 用例在扩展集合 tests-extended/ 里。 */
  extended?: true;
  /** 测试文件名（不带 .test.ts）和用例名里的一段文字。 */
  file: string;
  test: string;
}

const JAVA = 'src/main/java/com/mll/agentcore';
const CONCURRENT = "SELECT COUNT(*) AS n FROM runs WHERE status = 'running'";

export const MUTATIONS: Mutation[] = [
  // 笔记
  {
    target: 'node',
    title: '批准后的笔记不入库，`tool.completed` 照常发出',
    edits: [{ file: 'src/runner/tool-call.ts', find: '      persist?.(db);\n', replace: '' }],
    file: '05-notes',
    test: '批准后按 note_id 读到笔记',
  },
  {
    target: 'node',
    title: '批准时改了参数，仍按模型给的原参数保存',
    edits: [
      {
        file: 'src/services/approve-tool-call.ts',
        find: 'deliverApproval(runId, callId, { decision, arguments: finalArgs })',
        replace: 'deliverApproval(runId, callId, { decision, arguments: original })',
      },
    ],
    file: '05-notes',
    test: '批准时改了参数：保存的是改过的内容',
  },
  {
    target: 'python',
    title: '笔记和 `tool.completed` 分两个事务写，中间可以被取消打断',
    edits: [
      {
        file: 'agent_core/runner/tool_call.py',
        find: '    content = to_json_text(output.result)\n',
        replace:
          '    if output.persist is not None:\n        output.persist(deps.db)\n' +
          "        await __import__('asyncio').sleep(0)\n" +
          '    content = to_json_text(output.result)\n',
      },
      {
        file: 'agent_core/runner/tool_call.py',
        find: '        if output.persist is not None:\n            output.persist(deps.db)\n',
        replace: '',
      },
    ],
    file: '06-cancel',
    test: '批准和取消几乎同时到达',
  },
  {
    target: 'node',
    title: '按 id 读取笔记时不检查归属',
    edits: [
      {
        file: 'src/store/notes.ts',
        find: "WHERE id = ? AND owner = ?').get(id, owner)",
        replace: "WHERE id = ? AND length(?) > 0').get(id, owner)",
      },
    ],
    file: '08-auth',
    test: '其他密钥的笔记',
  },
  {
    target: 'node',
    title: '笔记列表里混进其他密钥的笔记',
    edits: [
      {
        file: 'src/store/notes.ts',
        find: 'WHERE owner = ? AND rowid',
        replace: "WHERE ? <> '' AND rowid",
      },
    ],
    file: '08-auth',
    test: '其他密钥的笔记',
  },
  {
    target: 'node',
    title: '笔记列表按 id 排序，不按写入顺序',
    edits: [{ file: 'src/store/notes.ts', find: 'ORDER BY rowid', replace: 'ORDER BY id' }],
    file: '05-notes',
    test: '按写入顺序排列',
  },
  {
    target: 'node',
    title: '最后一页的 `next_after` 不是 null',
    edits: [
      {
        file: 'src/routes/notes.ts',
        find: 'notes.length > limit ?',
        replace: 'notes.length > 0 ?',
      },
    ],
    file: '05-notes',
    test: '按写入顺序排列',
  },
  {
    target: 'node',
    title: '`after` 指向不存在的笔记时，当成从头开始',
    edits: [
      {
        file: 'src/routes/notes.ts',
        find: "throw new ApiError(400, 'invalid_cursor', 'after 指定的笔记不存在');",
        replace: '',
      },
    ],
    file: '01-storage',
    test: '笔记列表的 after 指向不存在的笔记',
  },

  // 计算器
  {
    target: 'node',
    title: '计算器只算第一个空格之前的内容，`1 + 2` 得 1',
    edits: [
      {
        file: 'src/tools/calculator.ts',
        find: 'evaluate(String(args.expression))',
        replace: "evaluate(String(args.expression).trim().split(' ')[0] ?? '')",
      },
    ],
    file: '05-calculator',
    test: '计算 "1 + 2" 得到 3',
  },
  {
    target: 'node',
    title: '连续的除法从右往左算，`8/4/2` 得 4',
    edits: [
      {
        file: 'src/tools/arithmetic.ts',
        find: 'value /= this.parseFactor()',
        replace: 'value /= this.parseTerm()',
      },
    ],
    file: '05-calculator',
    test: '计算 "8/4/2" 得到 1',
  },
  {
    target: 'node',
    title: '表达式后面多出的内容被忽略，`1 2` 得 1',
    edits: [{ file: 'src/tools/arithmetic.ts', find: '  parser.expectEnd();\n', replace: '' }],
    file: '05-calculator',
    test: '"1 2" 无法得到有限数值',
  },
  {
    target: 'rust',
    title: '整数结果写成 `3.0`',
    edits: [
      {
        file: 'src/tools.rs',
        find: 'json!({"value": number(value)})',
        replace: 'json!({"value": value})',
      },
    ],
    file: '05-calculator',
    test: '1+2 的结果写成整数 3',
  },

  // 并发
  {
    target: 'node',
    title: '同时执行的任务多于 3 个时，丢掉工具消息',
    edits: [
      {
        file: 'src/runner/tool-call.ts',
        find: '  insertMessage(deps.db, {',
        replace: `  if (Number(deps.db.prepare("${CONCURRENT}").get()?.n) > 3) return;\n  insertMessage(deps.db, {`,
      },
    ],
    file: '05-concurrency',
    test: '50 个会话同时执行带工具的任务',
  },
  {
    target: 'node',
    title: '取消和完成同时发生时，写入两个终态事件',
    edits: [
      {
        file: 'src/store/runs.ts',
        find: 'WHERE id = ? AND status NOT IN ${TERMINAL_SQL}`',
        replace: 'WHERE id = ?`',
      },
      {
        file: 'src/services/cancel-run.ts',
        find: '  if (isTerminal(run.status)) return run;\n',
        replace: '',
      },
    ],
    file: '06-cancel',
    test: '取消与完成几乎同时发生',
  },

  // 发给模型的请求
  {
    target: 'node',
    title: '发给模型的请求不带会话历史',
    edits: [
      {
        file: 'src/runner/executor.ts',
        find: 'listMessages(this.deps.db, run.sessionId).flatMap(',
        replace:
          'listMessages(this.deps.db, run.sessionId).filter((m) => m.runId === run.id).flatMap(',
      },
    ],
    file: '04-model-request',
    test: '同一会话的下一个任务带上此前每个任务的 user、assistant 消息',
  },
  {
    target: 'node',
    title: '模型名写死，不读 `LLM_MODEL`',
    edits: [
      { file: 'src/llm/chat-client.ts', find: 'model: llm.model', replace: "model: 'wrong-model'" },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },
  {
    target: 'node',
    title: '请求模型时不带 `LLM_API_KEY`',
    edits: [
      {
        file: 'src/llm/chat-client.ts',
        find: "llm.apiKey === '' ?",
        replace: "llm.apiKey !== '-' ?",
      },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },
  {
    target: 'node',
    title: '把此前任务的工具结果也带给模型',
    edits: [
      {
        file: 'src/runner/executor.ts',
        find: '      return [];\n',
        replace:
          "      return [{ role: 'tool', tool_call_id: message.toolCallId ?? '', content: message.content }];\n",
      },
    ],
    file: '04-model-request',
    test: '此前任务的工具调用和工具结果不带给模型',
  },
  {
    target: 'node',
    title: '交给模型的工具结果是空的',
    edits: [
      {
        file: 'src/runner/executor.ts',
        find: 'content: outcome.content });',
        replace: "content: '{}' });",
      },
    ],
    file: '04-model-request',
    test: '下一步的请求带上本次回复的 tool_calls',
  },
  {
    target: 'node',
    title: '工具的参数 Schema 少了说明',
    edits: [
      {
        file: 'src/tools/calculator.ts',
        find: "    description: '四则运算，自动执行',\n",
        replace: '',
      },
    ],
    file: '04-model-request',
    test: '工具的参数 Schema 和规格逐字段相等',
  },
  {
    target: 'node',
    title: '步数上限多放过一次请求',
    edits: [{ file: 'src/runner/executor.ts', find: 'MAX_STEPS = 8', replace: 'MAX_STEPS = 9' }],
    file: '04-model-request',
    test: '超过步数上限时，模型一共只收到 8 次请求',
  },
  {
    target: 'rust',
    title: '本机的模型请求经过环境变量里的代理',
    edits: [{ file: 'src/runner.rs', find: '            .no_proxy()\n', replace: '' }],
    file: '04-model-request',
    test: '环境里有代理变量时',
  },

  // 解析模型的流
  {
    target: 'node',
    title: '忽略流里的 `error` 分片，把截断的文字当成完整回复',
    edits: [
      {
        file: 'src/llm/chat-client.ts',
        find: "if (typeof error === 'object' && error !== null) {",
        replace: 'if (error === chunk) {',
      },
    ],
    file: '04-model-stream',
    test: '输出到一半收到 error 分片',
  },
  {
    target: 'node',
    title: '模型的流提前断开时，把已收到的文字当成完整回复',
    edits: [
      {
        file: 'src/llm/chat-client.ts',
        find: "throw new ModelError('llm_stream_interrupted', '模型的流在 [DONE] 之前结束')",
        replace: 'return accumulator.result()',
      },
      {
        file: 'src/llm/chat-client.ts',
        find: "throw new ModelError('llm_stream_interrupted', `与模型服务的连接中断：${String(error)}`)",
        replace: 'return new ReplyAccumulator().result()',
      },
    ],
    file: '04-executor',
    test: '模型的流在 [DONE] 之前断开',
  },
  {
    target: 'node',
    title: '不看响应的 `Content-Type`，网页也当成流来读',
    edits: [
      {
        file: 'src/llm/chat-client.ts',
        find: '!/^text\\/event-stream\\s*(;|$)/i.test(contentType)',
        replace: "contentType === '-'",
      },
    ],
    file: '04-model-stream',
    test: 'Content-Type 是 text/html',
  },
  {
    target: 'node',
    title: '因为长度上限停下时没有标出 `truncated`',
    edits: [
      { file: 'src/runner/executor.ts', find: 'output, truncated });', replace: 'output });' },
    ],
    file: '04-model-stream',
    test: '因为长度上限停下时任务仍算完成',
  },
  {
    target: 'node',
    title: '逐块解码时不保留切断的字节，汉字变成乱码',
    edits: [
      {
        file: 'src/llm/sse.ts',
        find: 'decoder.decode(value, { stream: true })',
        replace: 'decoder.decode(value)',
      },
    ],
    file: '04-model-stream',
    test: '行结束符是 LF，数据逐字节到达',
  },
  {
    target: 'node',
    title: '只认 `\\n` 换行，用单独的 `\\r` 分行时读不出事件',
    edits: [
      { file: 'src/llm/sse.ts', find: 'rest.search(/[\\r\\n]/)', replace: 'rest.search(/\\n/)' },
    ],
    file: '04-model-stream',
    test: '行结束符是 CR，数据逐字节到达',
  },
  {
    target: 'node',
    title: '单个事件不设上限',
    edits: [
      {
        file: 'src/llm/sse.ts',
        find: 'MAX_EVENT_BYTES = 1024 * 1024',
        replace: 'MAX_EVENT_BYTES = Infinity',
      },
    ],
    file: '04-model-stream',
    test: '单个事件超过 1 MiB',
  },
  {
    target: 'node',
    title: '工具调用的参数分片不按 `index` 拼接',
    edits: [
      {
        file: 'src/llm/accumulator.ts',
        find: 'this.toolCalls.get(part.index) ??',
        replace: '[...this.toolCalls.values()].at(-1) ??',
      },
    ],
    file: '05-tools',
    test: '同一次回复既有文字又有两个调用、参数分片交错',
  },
  {
    target: 'node',
    title: '一个表情被切成两片时，推送的文字和保存的文字不一样',
    edits: [
      {
        file: 'src/llm/accumulator.ts',
        find: 'delta.content.toWellFormed()',
        replace: 'delta.content',
      },
    ],
    file: '04-model-stream',
    test: '一个表情的两半落在两个分片里',
  },

  // 事件流、续传、取消
  {
    target: 'node',
    title: '补发只发第一页，后面的事件漏掉',
    edits: [
      {
        file: 'src/routes/events.ts',
        find: 'if (closed || page.length < REPLAY_PAGE_SIZE) break;',
        replace: 'break;',
      },
    ],
    file: '07-resume',
    test: '一次补发几千个事件',
  },
  {
    target: 'node',
    title: '先补发、补发完再订阅，补发期间写入的事件丢失',
    edits: [
      {
        file: 'src/routes/events.ts',
        find: 'const unsubscribe = app.bus.subscribe(run.id, (event) => {',
        replace:
          'let unsubscribe = () => {};\n' +
          '  const subscribe = () => (unsubscribe = app.bus.subscribe(run.id, (event) => {',
      },
      {
        file: 'src/routes/events.ts',
        find: '  });\n  const heartbeat = setInterval',
        replace: '  }));\n  const heartbeat = setInterval',
      },
      {
        file: 'src/routes/events.ts',
        find: '  replaying = false;\n',
        replace: '  replaying = false;\n  subscribe();\n',
      },
    ],
    file: '07-resume',
    test: '第一次连接：补发期间写入的事件',
  },
  {
    target: 'python',
    title: '先查一次历史发完、再订阅，补发期间写入的事件丢失',
    edits: [
      {
        file: 'agent_core/routes/events.py',
        find:
          '    while True:\n        with core.bus.subscribe(run_id) as subscription:\n' +
          '            while subscription.accepting_events and (\n' +
          '                batch := list_events_after(core.db, run_id, last_sent, REPLAY_BATCH)\n' +
          '            ):\n',
        replace:
          '    for event in list_events_after(core.db, run_id, last_sent, 1_000_000):\n' +
          '        yield format_event(event)\n        last_sent = event.seq\n' +
          '        if is_terminal_event(event):\n            return\n' +
          '    while True:\n        with core.bus.subscribe(run_id) as subscription:\n' +
          '            while batch := []:\n',
      },
    ],
    file: '07-resume',
    test: '带 Last-Event-ID 续接：补发期间写入的事件',
  },
  {
    target: 'node',
    title: '补发期间收到的实时事件没有补上，任务结束后客户端一直等不到终态',
    edits: [
      {
        file: 'src/routes/events.ts',
        find: '  for (const event of buffered) send(event);\n',
        replace: '',
      },
    ],
    file: '07-resume',
    test: '任务在补发途中结束',
  },
  {
    target: 'node',
    title: '补发和实时的衔接处不按序号去重，同一个事件发两次',
    edits: [
      {
        file: 'src/routes/events.ts',
        find: 'if (closed || event.seq <= lastSent) return;',
        replace: 'if (closed) return;',
      },
    ],
    file: '07-resume',
    test: '历史要分很多批查：补发期间写入的事件',
  },
  {
    target: 'node',
    title: '`after` 优先于 `Last-Event-ID`',
    edits: [
      {
        file: 'src/http/cursor.ts',
        find: "headerValue ?? url.searchParams.get('after') ?? '0'",
        replace: "url.searchParams.get('after') ?? headerValue ?? '0'",
      },
    ],
    file: '07-resume',
    test: '带 Last-Event-ID 时从它之后续传',
  },
  {
    target: 'node',
    title: '取消只改状态，不中止正在进行的模型请求',
    edits: [
      { file: 'src/services/cancel-run.ts', find: '  app.activeRuns.abort(runId);\n', replace: '' },
    ],
    file: '06-cancel',
    test: '取消后立即中止正在进行的模型请求',
  },

  // 请求、幂等、归属
  {
    target: 'node',
    title: '请求体大小不设上限',
    edits: [
      {
        file: 'src/http/json.ts',
        find: 'MAX_BODY_BYTES = 1024 * 1024',
        replace: 'MAX_BODY_BYTES = 1024 ** 3',
      },
    ],
    file: '02-create-run',
    test: '请求体超过 1 MiB',
  },
  {
    target: 'node',
    title: '接受落单的代理项，存进数据库后变样',
    edits: [
      {
        file: 'src/http/json.ts',
        find: 'if (!isWellFormed(value)) {',
        replace: 'if (value === undefined) {',
      },
    ],
    file: '02-create-run',
    test: '（在 input 里）',
  },
  {
    target: 'python',
    title: '路径末尾多一个斜杠时重定向到原来的接口',
    edits: [
      {
        file: 'agent_core/web/server.py',
        find: 'redirect_slashes=False',
        replace: 'redirect_slashes=True',
      },
    ],
    file: '00-basics',
    test: '路径逐字匹配',
  },
  {
    target: 'node',
    title: '`GET //` 得到 500',
    edits: [
      {
        file: 'src/http/server.ts',
        find: 'URL.parse(`http://localhost${target}`)',
        replace: "new URL(target, 'http://localhost')",
      },
    ],
    file: '00-basics',
    test: '不能当成地址解析的请求目标',
  },
  {
    target: 'node',
    title: '同一个幂等键换了 `session_id`，仍当成重放',
    edits: [
      {
        file: 'src/services/idempotency.ts',
        find: 'snapshot === null ? [input, sessionId]',
        replace: 'snapshot === null ? [input]',
      },
    ],
    file: '08-idempotency',
    test: 'input 相同但 session_id 不同',
  },
  {
    target: 'node',
    title: '幂等键不分调用方，拿到别人的任务',
    edits: [
      {
        file: 'src/store/runs.ts',
        find: 'WHERE owner = ? AND idempotency_key = ?',
        replace: 'WHERE length(?) > 0 AND idempotency_key = ?',
      },
    ],
    file: '08-idempotency',
    test: '不同的密钥可以使用相同的 Idempotency-Key',
  },
  {
    target: 'node',
    title: '接受含空格的幂等键',
    edits: [
      {
        file: 'src/services/idempotency.ts',
        find: '/^[!-~]{1,255}$/',
        replace: '/^[ -~]{1,255}$/',
      },
    ],
    file: '08-idempotency',
    test: '（含空格）',
  },

  // 启动和退出
  {
    target: 'node',
    title: '`PORT=+4020` 也能启动',
    edits: [
      {
        file: 'src/config.ts',
        find: '/^[0-9]+$/.test(raw) ? Number(raw) : NaN',
        replace: 'Number(raw)',
      },
    ],
    file: '00-basics',
    test: 'PORT 为 "+4020" 时启动失败',
  },
  {
    target: 'node',
    title: '通过符号链接能对同一个数据文件启动两个实例',
    edits: [
      {
        file: 'src/db/instance-lock.ts',
        find: '`${realPathOf(dbPath)}.lock`',
        replace: '`${dbPath}.lock`',
      },
    ],
    file: '04-restart',
    test: '通过符号链接指到同一个数据文件',
  },
  {
    target: 'node',
    title: '重启后，上次没结束的任务一直停在 running',
    edits: [
      {
        file: 'src/main.ts',
        find: 'recoverUnfinishedRuns(app)',
        replace: '[recoverUnfinishedRuns].length - 1',
      },
    ],
    file: '04-restart',
    test: '重启后，未结束的任务变为 failed',
  },
  {
    target: 'python',
    title: '收到 SIGINT 后以非 0 的退出码结束',
    edits: [
      { file: 'agent_core/main.py', find: 'signal.signal(sig, signal.SIG_IGN)', replace: 'pass' },
    ],
    file: '04-restart',
    test: '收到 SIGINT 后以退出码 0 结束',
  },

  // 同样的错误换一种语言植入，确认拦住它们的不是某份实现特有的行为
  {
    target: 'rust',
    title: '批准后的笔记不入库（Rust）',
    edits: [
      {
        file: 'src/db.rs',
        find: 'FROM runs WHERE id = ?5"',
        replace: 'FROM runs WHERE id = ?5 AND 0"',
      },
    ],
    file: '05-notes',
    test: '批准后按 note_id 读到笔记',
  },
  {
    target: 'rust',
    title: '计算器只算第一个空格之前的内容（Rust）',
    edits: [
      {
        file: 'src/tools.rs',
        find: 'evaluate(expression)?',
        replace: "evaluate(expression.trim().split(' ').next().unwrap_or_default())?",
      },
    ],
    file: '05-calculator',
    test: '计算 "1 + 2" 得到 3',
  },
  {
    target: 'rust',
    title: '同时执行的任务多于 3 个时，丢掉工具消息（Rust）',
    edits: [
      {
        file: 'src/db.rs',
        find: '    add_message(\n        tx,\n        &run,\n        &id("msg"),\n        "tool",',
        replace:
          `    if tx.query_row("${CONCURRENT}", [], |row| row.get::<_, i64>(0))? > 3 {\n` +
          '        append_event(tx, run_id, kind, event)?;\n        return Ok(content);\n    }\n' +
          '    add_message(\n        tx,\n        &run,\n        &id("msg"),\n        "tool",',
      },
    ],
    file: '05-concurrency',
    test: '50 个会话同时执行带工具的任务',
  },
  {
    target: 'rust',
    title: '发给模型的请求不带会话历史（Rust）',
    edits: [
      {
        file: 'src/db.rs',
        find: "WHERE session_id = ?1 AND role IN ('user', 'assistant') ORDER BY position",
        replace:
          "WHERE session_id = ?1 AND role = 'user' AND position = (SELECT MAX(position) FROM messages WHERE session_id = ?1)",
      },
    ],
    file: '04-model-request',
    test: '同一会话的下一个任务带上此前每个任务的 user、assistant 消息',
  },
  {
    target: 'rust',
    title: '模型名写死（Rust）',
    edits: [
      { file: 'src/model.rs', find: '"model": config.name', replace: '"model": "wrong-model"' },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },
  {
    target: 'rust',
    title: '请求模型时不带密钥（Rust）',
    edits: [
      { file: 'src/model.rs', find: 'if !config.api_key.is_empty() {', replace: 'if false {' },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },

  // Java：和 Rust 植入同样的六处，后三处是 Java 和 Spring 特有的
  {
    target: 'java',
    title: '批准后的笔记不入库（Java）',
    edits: [
      {
        file: `${JAVA}/runner/RunJournal.java`,
        find: '        result.persist().run();\n',
        replace: '',
      },
    ],
    file: '05-notes',
    test: '批准后按 note_id 读到笔记',
  },
  {
    target: 'java',
    title: '计算器只算第一个空格之前的内容（Java）',
    edits: [
      {
        file: `${JAVA}/tool/Calculator.java`,
        find: 'arguments.get("expression").textValue())',
        replace: 'arguments.get("expression").textValue().split(" ")[0])',
      },
    ],
    file: '05-calculator',
    test: '计算 "1 + 2" 得到 3',
  },
  {
    target: 'java',
    title: '同时执行的任务多于 3 个时，丢掉工具消息（Java）',
    edits: [
      {
        file: `${JAVA}/runner/RunJournal.java`,
        find: '        messages.insert(run.sessionId(), new Message(\n                Ids.next("msg"),',
        replace:
          '        if (runs.unfinishedIds().size() <= 3) messages.insert(run.sessionId(), new Message(\n                Ids.next("msg"),',
      },
    ],
    file: '05-concurrency',
    test: '50 个会话同时执行带工具的任务',
  },
  {
    target: 'java',
    title: '发给模型的请求不带会话历史（Java）',
    edits: [
      {
        file: `${JAVA}/runner/RunExecutor.java`,
        find: '!message.role().equals("tool")',
        replace: 'message.runId().equals(run.id())',
      },
    ],
    file: '04-model-request',
    test: '同一会话的下一个任务带上此前每个任务的 user、assistant 消息',
  },
  {
    target: 'java',
    title: '模型名写死（Java）',
    edits: [
      {
        file: `${JAVA}/llm/ChatClient.java`,
        find: 'llm.model(), messages',
        replace: '"mock", messages',
      },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },
  {
    target: 'java',
    title: '请求模型时不带密钥（Java）',
    edits: [
      {
        file: `${JAVA}/llm/ChatClient.java`,
        find: 'if (!llm.apiKey().isEmpty()) {',
        replace: 'if (false) {',
      },
    ],
    file: '04-model-request',
    test: '模型名取 LLM_MODEL',
  },
  {
    target: 'java',
    title: '整数结果写成 `3.0`（Java）',
    edits: [
      {
        file: `${JAVA}/tool/Calculator.java`,
        find: 'return (long) value;',
        replace: 'return value;',
      },
    ],
    file: '05-calculator',
    test: '1+2 的结果写成整数 3',
  },
  {
    target: 'java',
    title: '先补发、补发完再订阅，补发期间写入的事件丢失（Java）',
    edits: [
      {
        file: `${JAVA}/web/EventStreamController.java`,
        find:
          '        try (EventBus.Subscription subscription = bus.subscribe(runId)) {\n' +
          '            send(runId, cursor.getAsLong(), subscription, response.getOutputStream());',
        replace:
          '        long sent = cursor.getAsLong();\n' +
          '        try {\n' +
          '            OutputStream out = response.getOutputStream();\n' +
          '            write(out, "retry: 1000\\n\\n");\n' +
          '            for (RunEvent event : events.listAfter(runId, sent, Integer.MAX_VALUE)) {\n' +
          '                write(out, "id: " + event.seq() + "\\nevent: " + event.type()\n' +
          '                        + "\\ndata: " + json.write(event) + "\\n\\n");\n' +
          '                if (event.terminal()) {\n' +
          '                    return;\n' +
          '                }\n' +
          '            }\n' +
          '            out.flush();\n' +
          '        } catch (IOException e) {\n' +
          '            return;\n' +
          '        }\n' +
          '        // 历史发完了，从现在开始只要新的\n' +
          '        sent = runs.get(runId).lastSeq();\n' +
          '        try (EventBus.Subscription subscription = bus.subscribe(runId)) {\n' +
          '            send(runId, sent, subscription, response.getOutputStream());',
      },
    ],
    file: '07-resume',
    test: '第一次连接：补发期间写入的事件',
  },
  {
    target: 'java',
    title: '发起任务的方法没有事务，提交后的通知被丢弃，任务一直停在 queued',
    edits: [
      {
        file: `${JAVA}/service/RunService.java`,
        find: '    @Transactional\n    public CreateRunResult create(',
        replace: '    public CreateRunResult create(',
      },
    ],
    file: '04-executor',
    test: '事件依次为 run.started',
  },
  {
    target: 'java',
    title: '不处理 SIGTERM，以 143 退出（Java）',
    edits: [
      {
        file: `${JAVA}/AgentCoreApplication.java`,
        find: 'Signal.handle(new Signal(name), signal -> System.exit(0));',
        replace: '',
      },
    ],
    file: '04-restart',
    test: '收到 SIGTERM 后关闭事件流连接并以退出码 0 结束',
  },
  {
    target: 'java',
    title: '关服时停下补发，跳过没发完的历史，把后面的事件照样发出去',
    edits: [
      {
        file: `${JAVA}/web/EventStreamController.java`,
        find:
          '        while (!subscription.stopped()) {\n' +
          '            List<RunEvent> page = events.listAfter(runId, sent, PAGE_SIZE);\n',
        replace:
          '        for (boolean last = false; !last; ) {\n' +
          '            last = subscription.stopped();\n' +
          '            List<RunEvent> page =\n' +
          '                    events.listAfter(runId, last ? sent + PAGE_SIZE : sent, PAGE_SIZE);\n',
      },
    ],
    extended: true,
    file: '07-shutdown',
    test: '补发途中收到 SIGTERM',
  },
];
