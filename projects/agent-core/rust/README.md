# Agent 服务核心：Rust 参考实现

服务用 axum 处理 HTTP，用 Tokio 跑任务，用 SQLite 保存会话、消息、任务和事件。接口遵循[统一规格](../spec/README.md)，可以复制此目录作为独立 Cargo 包运行。编译需要 Rust 1.89 或以上和 C 工具链，SQLite 随依赖一起编译。

在仓库根目录启动模拟模型：

```bash
pnpm mock-llm
```

另开一个终端，从仓库根目录启动服务：

```bash
cd projects/agent-core/rust
API_KEYS=demo-key PORT=4030 cargo run --locked
```

创建任务后，在事件流地址中替换响应里的 `run_…`：

```bash
curl -sS http://127.0.0.1:4030/v1/runs \
  -H 'Authorization: Bearer demo-key' \
  -H 'Content-Type: application/json' \
  -d '{"input":"你好"}'

curl -N http://127.0.0.1:4030/v1/runs/run_…/events \
  -H 'Authorization: Bearer demo-key'
```

服务默认监听 `127.0.0.1:4020`，默认模型地址为 `http://127.0.0.1:4010/v1`。可通过 `LLM_BASE_URL` 换成其他兼容 Chat Completions 的模型地址。默认数据库为 `./data/agent-core.db`。并行启动多个实例时，为每个实例指定不同的 `PORT` 和 `DB_PATH`。

## 源码

| 文件 | 职责 |
| --- | --- |
| `main.rs`、`config.rs` | 初始化数据库、恢复任务、启动 HTTP、处理退出信号 |
| `domain.rs` | 定义任务、事件、消息和错误 |
| `http.rs` | 处理路由、鉴权、跨域、输入校验和 SSE 续传 |
| `db.rs`、`schema.sql` | 独占数据文件，在事务里写入状态变化和对应事件 |
| `runner.rs` | 启动任务、运行模型循环、响应工具决定和取消 |
| `model.rs` | 读取模型的 SSE 响应，按工具索引拼接分片 |
| `tools.rs`、`tools.schema.json` | 校验和执行内置工具，提供模型请求里的工具定义 |

事件写入 SQLite 并提交后，`watch` 信号才唤醒订阅者。订阅者总是按自己的游标从 SQLite 查询，因此一个通知可以对应多条事件。每条 SSE 连接的生命周期独立于任务。

## 检查

在仓库根目录执行：

```bash
cargo test --locked --manifest-path projects/agent-core/rust/Cargo.toml
pnpm contract --target projects/agent-core/rust
```
