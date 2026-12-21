# 工作台启动与端到端联调

## 启动工作台

在仓库根目录安装依赖，使用项目要求的 Node.js 版本和 Rust 1.89 或更高版本。

```bash
pnpm install --frozen-lockfile
node projects/stage12/dev.mjs
```

打开终端显示的工作台链接即可进入。如果手动打开 `http://127.0.0.1:5178/`，把终端里的演示凭据粘贴到工作台。端口被占用时可用 `WORKBENCH_WEB_PORT=5188` 指定其他端口，用 `WORKBENCH_WEB_PORT=0` 自动选取空闲端口。按 Ctrl+C 结束运行。

Vite 把同源的 `/v1` HTTP 和 WebSocket 请求交给 Rust Edge。Edge 与策略边车确认权限，再交给 Node BFF。BFF 使用 Node Agent Core 和 Realtime Gateway。模型回复来自本机 Mock LLM。

| 输入 | 工作台可看到的效果 |
| --- | --- |
| `请介绍工作台` | 收到普通文本回复 |
| `[[scenario:travel-note]] 请核对上海差旅住宿费，并保存核对笔记。` | 确认后保存核对笔记，并展示示例资料的引用 |
| `写入笔记 [[scenario:tool-approval]]` | 等待确认，允许后保存，拒绝后显示取消保存 |
| `缓慢回复 [[scenario:slow]]` | 回复逐段到来，可在运行中取消 |
| `模拟断流 [[scenario:stream-cut]]` | 收到一部分内容后运行失败，可重新发起普通请求 |

每次启动都生成临时演示凭据和隔离的 SQLite 文件。服务只监听本机回环地址。退出时关闭服务并清理临时数据。Rust 构建缓存默认在 `projects/stage12/target/edge-http`，可用 `CARGO_TARGET_DIR` 覆盖。

## 检查工作台链路

在仓库根目录运行。本机安装了 `redis-server` 时，脚本会启动独立的 Redis。也可以用 `REDIS_URL` 连接已有实例，例如课程 Compose 提供的 Redis。

```bash
node projects/stage12/check-workbench.mjs
# 或使用 Compose 提供的 Redis
REDIS_URL=redis://127.0.0.1:56379 node projects/stage12/check-workbench.mjs
```

所有业务 HTTP 和 WebSocket 断言都从 Rust Edge 进入。两个实际 Realtime Gateway 实例共享测试独有的 Redis 前缀。Redis 里的未消费短票会自行过期。联调转发器把 BFF 的 HTTP 创建、换票送到第一个实例，把 BFF 的 WebSocket 连接送到第二个实例。这样可验证第二个实例能消费第一个实例签发的票据，也能收到第一个实例发布的新运行通知。

| 场景 | 检查 |
| --- | --- |
| 业务入口与幂等 | 创建并回读会话，同键同输入只新建一次，同键异输入返回 409 |
| 人工审批 | 确认后完成工具调用，拒绝后记录失败并继续本次任务 |
| 差旅笔记 | 核对审批参数、工具返回的笔记编号和最终正文引用 |
| 取消和历史 | 在模型输出期间取消，历史包含先前的增量和取消终态，按游标读取补洞 |
| 实时与重连 | 会话与运行共用一条 WebSocket，断线换票，重连只补游标之后的事件，重复使用票据被拒绝 |
| 权限边界 | 只读凭据无法创建，同租户不同主体的运行不可读写或订阅，异源握手被拒绝 |
| 失败恢复 | 模型断流保留失败终态，Agent Core 重启能恢复未完成运行的失败终态，后续可发起新运行 |

报告默认写入系统临时目录，路径显示在终端。任一检查失败时，脚本返回退出码 1。CI 可指定 JUnit 报告路径。

```bash
WORKBENCH_JUNIT_PATH=artifacts/stage12-workbench.xml node projects/stage12/check-workbench.mjs
```
