# 工作台知识服务

工作台通过 Rust Edge 和 Node BFF 接入知识库。BFF 校验工作区归属后，使用内部凭据和 Edge 身份上下文调用知识服务。知识服务在 SQLite 中按租户、主体和工作区隔离文档与回答。仓库根目录运行 `node projects/stage12/dev.mjs` 可启动完整工作台。

## 单独启动

需要 Python 3.12 或更高版本。运行服务只用 Python 标准库。在本目录执行：

```sh
KNOWLEDGE_INTERNAL_TOKEN=local-demo-only DB_PATH=/tmp/stage12-knowledge.sqlite python3 server.py
```

`HOST` 默认为 `127.0.0.1`，只接受 IPv4 回环地址。用 `PORT` 配置端口，默认 `4312`。未指定 `DB_PATH` 时，数据库为当前目录的 `knowledge.sqlite`。连接 BFF 时，`KNOWLEDGE_URL` 指向服务地址，两边使用同一个 `KNOWLEDGE_INTERNAL_TOKEN`。`GET /healthz` 返回 `{"ok":true}`。

## 文档版本与笔记计划

- 导入纯文本或 Markdown。每个请求的 JSON 体最多 64 KiB，原文最多 32,000 个 UTF-8 字节。摄取按段落和长度切分，保留原文和每段的字符区间。同工作区、同一标题再次导入时发布新版本。内容与生效版本一致时，重试直接返回已有版本。
- 原文、切片和生效版本指针在同一事务里提交。若新版本会使工作区文档列表的完整 JSON 响应超过 Edge 的 8 MiB 上限，事务回滚并返回 HTTP 422。回滚已发布的文档只切换生效版本，之后仍可按明确的版本号读取原文。引用的 `start` 和 `end` 是原文的 Unicode 字符索引，左闭右开。Python 用 `text[start:end]`，JavaScript 用 `Array.from(text).slice(start, end).join('')` 回读。
- 搜索只扫描生效版本的切片。可在工作台导入《差旅管理办法》，输入原文「第 4.2 条 上海住宿每晚上限 650 元。超出部分须补充说明。」，再问「上海住宿每晚上限是多少？」。「深圳租车每天限额是多少？」没有对应证据，应得到拒答。
- 检索在本地融合词项和概念特征，从原文提取明确证据。时效检查识别标题中的草案、征求意见、废止标记，以及同文同版本紧邻下一句的明确回指和状态说明。服务的文档版本由上传或回滚决定。文件中复杂的跨条款关系和生效日期仍需读者查原文核对。
- 命中时保存回答快照。生成 `save_note` 计划时，服务根据回答 ID 恢复同一个范围内的快照，再校验历史原文与引用是否一致。请求体只提交工作区、回答 ID 和标题。预览和提交使用该回答的原始版本，工具执行由 Agent Core 在审批通过后处理。

公开端点详见 [工作台 OpenAPI](../../../packages/contracts/openapi.yaml)。

## 检查

在本目录执行：

```sh
python3 -m unittest discover -s tests
python3 evaluate.py
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked mypy
```

评测使用临时数据库，将固定样本送入生产摄取和检索路径。联调使用仓库根目录下的 `node projects/stage12/check-workbench.mjs`。
