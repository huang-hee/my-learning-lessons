# 工作台发布演练与复盘

在仓库根目录安装锁定依赖并准备 Node.js 和 Rust 后，运行演练。脚本在回环地址启动独立的 Rust Edge、Policy Sidecar 和 Node BFF，使用临时 SQLite 和临时 Edge 配置。演练结束后保留报告，清理进程、配置和数据库。

```bash
STAGE12_REPORT_PATH=/tmp/stage12-release.json node projects/stage12/release/drill.mjs
```

## 先检查业务，再回滚

1. 启动已知可用的 Edge 配置，通过公开 API 创建会话，再从 BFF 的会话列表读回。业务探针同时检查状态码、响应所指向的原会话和请求 ID。
2. 应用一份漏配 `POLICY_URL` 的候选配置，在同一端口重启 Edge。`/healthz` 仍返回 200，原来成功的会话列表请求返回 503。这说明进程能接受连接，此时业务入口仍不可用。
3. 重新载入第 1 步保存的正常配置，再重启 Edge。检查健康端点、读回已有的会话、创建并读回新会话。报告记录配置恢复开始到业务冒烟通过的用时和每个阶段的请求 ID。

演练恢复的是 Edge 的运行配置。BFF 使用原来的 SQLite，以便检查回滚前后的数据连续性。GitHub Pages 发布课程站点，工作台的 Edge、BFF 和数据服务在本地演练。

## 读容量与预算

- `sample` 对同一个已知有效的会话列表请求发出 24 次调用，保持至多 4 个并发请求，从客户端发出请求计到完整 JSON 到达。失败和超时保留在可用性分母。成功样本的 P95 取排序后的第 `ceil(n × 0.95)` 项。
- 报告中的成功比例、P95 和请求吞吐描述的是这一批本机小样本。这里只有一个业务入口，采集窗口只有一次运行。课程 12.1 的最近 30 天三条业务旅程 SLO 仍为未评估。吞吐观察值只描述这 24 次请求，持续容量还需要长时间维持不同并发、跨进程与外部依赖，并观察队列、水位和错误率。
- `cost` 使用模拟人民币支出，单位为百万分之一元。三条旅程分别归集模型、检索或执行、失败和重试以及固定分摊费用，再除以各自成功完成数。样本用量分别为 40、30、16 个资源占用单位，每单位分摊 ¥0.10。

| 旅程 | 模拟总支出 | 成功数 | 单次预算 | 模拟单次成本 |
| --- | ---: | ---: | ---: | ---: |
| 知识问答 | ¥48 | 800 | ¥0.050 | ¥0.060 |
| 审批工单 | ¥19 | 200 | ¥0.100 | ¥0.095 |
| 企业回执到桌面同步 | ¥4 | 100 | ¥0.030 | ¥0.040 |

例如知识问答的 ¥48 包含 ¥34 成功模型支出、¥2 失败及重试、¥8 检索和 ¥4 固定分摊。它和企业回执到桌面同步两项的模拟单次成本超出各自预算。模型结果、企业审批和价目都使用本地样例，报告的金额是算例。

## 同一次验证归档故障证据

准备[联调环境](../workbench-tests.md)，在仓库根目录为本轮创建一个临时报告目录。每项检查成功后再执行下一项。用同一个 Cargo 构建目录复用 Rust 产物。

```bash
report_dir=$(mktemp -d)
export EDGE_JUNIT_PATH="$report_dir/stage12-edge.xml"
export WORKBENCH_JUNIT_PATH="$report_dir/stage12-workbench.xml"
export WORKBENCH_EVIDENCE_PATH="$report_dir/stage12-workbench.json"
export STAGE12_SLOW_CLIENT_JUNIT_PATH="$report_dir/stage12-slow-client.xml"
export STAGE12_REPORT_PATH="$report_dir/stage12-release.json"

node projects/stage12/check-edge.mjs &&
  node projects/stage12/check-workbench.mjs &&
  node projects/realtime-gateway/contract-tests/src/cli.ts \
    --target projects/realtime-gateway/node --junit "$STAGE12_SLOW_CLIENT_JUNIT_PATH" -- 06-slow-client &&
  STAGE12_REQUIRE_EVIDENCE=1 node projects/stage12/release/drill.mjs
```

| 证据 | 可复查的现象 |
| --- | --- |
| Edge HTTP | 策略中转不返回应答，真实 Edge 超时并返回 504 |
| 实时网关慢客户端 | 客户端实际暂停读取套接字。真实网关要求落后的订阅重新同步，按游标补齐，积压不退时以 4008 关闭，关闭握手超时后清理连接。快客户端照常接收。上游事件由测试夹具发送 |
| 工作台 JUnit | 双实例断线后按游标续传、并发请求和重复 Webhook 去重、Go 首次超时后重试、Agent Core 重启，以及 Java 和 BFF 重启后重放同一回执并进入 Rust 离线队列 |
| 工作台 JSON | 可定位知识检索、工单执行、企业回执和桌面同步的请求与业务编号 |

CI 可归档同一次执行生成的 JSON 和 JUnit。独立演练只提供自己的采样和回滚记录，外部报告路径留空时对应证据显示 `not-run`，`evidenceCoverage` 为 `partial`。设置 `STAGE12_REQUIRE_EVIDENCE=1` 后，完整证据是通过条件。报告无法读取、JUnit 格式无效、指定用例缺失、重名、失败或跳过时，演练写出失败报告并返回退出码 1。本机业务检查失败同样返回 1。模拟成本预算的超出结果保存在成本字段。

## 复盘时回答三个问题

- 为什么健康检查通过，业务却失败？把候选配置的进程状态和业务 503 对照，用请求 ID 定位。一项可执行的发布前动作是把受策略保护的业务请求加进冒烟，并校验应答是否符合契约。
- 恢复后怎么确认数据可用？同时保留发布前的记录和恢复后的新增记录，用业务查询复核两笔数据。涉及数据库变更的发布还要单独验证数据兼容及恢复路径。
- 能否据此判断 30 天目标及实际费用？先看当前样本覆盖的入口和环境，再列出长期采样、真实计价和持续负载所需的观测数据。

脚本的汇总和证据读取测试可用 `node --test projects/stage12/release/drill.test.mjs` 运行。
