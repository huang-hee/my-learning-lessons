# 模拟模型

从仓库根目录运行 `pnpm mock-llm`，端口默认为 4010。服务提供兼容 Chat Completions 的 `/v1/chat/completions`，根据最新用户消息的 `[[scenario:名称]]` 标记生成可重复的输出。

## 知识笔记

`knowledge-note` 是第 12 阶段工作台的内部场景。BFF 在确认会话与工作区归属后向知识服务取得计划，将它作为 `[[scenario:knowledge-note]] ` 后的无填充 Base64URL UTF-8 JSON 传给 Agent Core。计划包含 `answerId`、`question`、`tool: "save_note"`、`arguments: { title, content }` 和该回答的 `citations`。每条引用带文档 ID、标题、版本、片段 ID、字符区间和原文。

知识服务核对引用对应的原文与版本。模拟模型读取计划中的标题和带来源正文，发出一次 `save_note` 工具调用。Agent Core 请求人工审批，同意后写入笔记。模型按本轮工具结果回复保存状态。计划格式错误时，模型返回 HTTP 400。

## 工单计划

`task-ticket` 是任务中心的内部场景。BFF 将 `{ title, description, scenario }` 编码为无填充 Base64URL UTF-8 JSON，接在 `[[scenario:task-ticket]] ` 后。模型使用原计划调用一次 `request_ticket`。收到 `{ approved: true }` 时回复工单申请已获准提交，工单进度在任务中心查询。
