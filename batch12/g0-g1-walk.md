# 第十二批 G0/G1 走查记录

## 走查范围

- G0 课程 12.1～12.3
- G1 课程 12.4～12.7
- `packages/contracts`
- `projects/stage12/compose.yaml`
- `projects/edge-gateway/rust`
- `projects/edge-policy-rust`
- `curriculum/curriculum.json`
- `packages/curriculum/src/schema.ts`
- `packages/curriculum/test/curriculum-data.test.ts`
- `docs/02-课程大纲.md`
- `docs/项目进度.md`
- Figma「实战 · Agent 工作台」新增 G0/G1 画板

走查依据为 `batch12/batch12-design.md`、课程编写规范、Agent Core 规格和 Realtime Gateway 规格。

## 课程判题结果

| 课程 | 参考答案 | starter | 结果 |
| --- | ---: | ---: | --- |
| 12.1 产品场景与非功能目标 | 5/5 | 失败 | 通过预期 |
| 12.2 上下文图与数据拥有权 | 5/5 | 失败 | 通过预期 |
| 12.3 API、事件与工程骨架 | 5/5 | 失败 | 通过预期 |
| 12.4 Axum Edge Gateway | 5/5 | 失败 | 通过预期 |
| 12.5 鉴权与租户上下文 | 6/6 | 失败 | 通过预期 |
| 12.6 限流与策略边车 | 6/6 | 失败 | 通过预期 |
| 12.7 Edge 契约与故障测试 | 6/6 | 失败 | 通过预期 |

G0 三节的 Vitest 均为 5/5。G1 八个 starter/solution Cargo 包均通过 `cargo test --locked`，starter 的失败要求由课程判题命令验证。

## 公共契约走查

- 请求上下文包含 `requestId`、`subjectId`、`tenantId`、Scope 和 `traceparent`。
- 事件信封包含版本、类型、序号、`runId`、`requestId` 和数据。
- 幂等请求按租户和幂等键组合，避免跨租户冲突。
- 错误信封包含错误码、消息、`requestId` 和 `retryable`。
- Compose 提供 PostgreSQL、Redis 和健康检查，配置验证通过。
- Stage 12 已登记课程总表、课程大纲和项目进度，12.1～12.7 状态均为 `published`。

## Rust Edge 走查

- `/healthz` 不要求凭据。
- API Key Bearer 和 RS256 JWT/OIDC 验证均有实现。
- JWT 校验包含 `issuer`、`audience`、`exp`、`nbf`、`tenant_id` 和 Scope。
- JWKS 读取设置超时并使用缓存。
- Bearer 方案允许方案名与凭据之间存在多个空格，并拒绝格式错误的凭据。
- `x-request-id` 支持透传和自动生成，`traceparent` 继续向下游传递。
- 鉴权失败返回 401 和 `WWW-Authenticate: Bearer`。
- 业务资源归属和领域权限仍由 Node BFF 判断，Edge 不直接拥有业务事实。

隔离 Cargo 缓存后，`projects/edge-gateway/rust` 的单元测试 6/6 通过。

## 策略边车走查

- 支持 Scope 和租户隔离策略。
- 请求体、请求头和 Origin 白名单有独立策略函数。
- 固定窗口限流在 `limit = 0` 时拒绝请求，剩余次数使用安全的饱和计算。
- Webhook 使用 HMAC-SHA256 签名校验，空 secret 返回配置错误，不触发 panic。
- Sidecar 提供 `/healthz` 和策略检查接口，响应包含拒绝码、原因、重试信息和审计上下文。
- Sidecar README 明确内部端点依赖 Edge 的外部鉴权，Sidecar 不负责身份签发。
- Rust 单元测试 6 个、集成契约测试 2 个和 Clippy 严格检查通过。

## 走查中发现并修复的问题

1. G1 四节课最初使用重复课文模板，未分别覆盖网关、鉴权、限流策略和故障契约。已按课程主题重写。
2. G1 课文中的 Quiz `options` JSX 属性缺少表达式花括号。已统一修复。
3. G1 课文代码引用曾超出源文件实际行数。已改为有效的源文件范围。
4. 12.5、12.6、12.7 的 starter `main.rs` 存在无效 Rust 语法。已修复并通过 Cargo 测试。
5. 12.5 Bearer 解析只接受单个空格。starter、solution 和核心 Edge 已统一支持多个空格。
6. Edge 测试中响应体消费后继续访问响应对象，触发 Rust 所有权编译错误。已先保存状态和响应头再消费 body。
7. 策略边车的空 HMAC secret 会 panic。已改成可观察的配置错误。
8. 限流上限为 0 时存在整数下溢风险。已改成直接拒绝并安全计算剩余次数。
9. 12.7 课文曾缺少审计字段来源约束。已明确 `requestId`、`tenantId` 和 `subjectId` 只能由已鉴权 Edge 注入。
10. 12.4～12.7 练习要求数量曾与 `cases.json` 不一致。已按实际用例数量同步课文。
11. 站点构建曾发现 12.6、12.7 的代码片段范围超出源文件，已按实际行数修正并通过 Rspress 构建。

## Figma 走查

Figma MCP 已连接到现有「实战 · Agent 工作台」文件。G0/G1 新增并复验以下画板：

- Workbench Shell 与 Rust Edge 状态
- 登录与权限
- 限流与策略拒绝
- Agent 项目与契约状态
- Mobile Shell
- Mobile 权限状态

已复用现有工作台顶栏和设计 token，覆盖正常、401、429、策略拒绝、契约通过和等待状态。Figma 保存版本为 `2435328877266233701`。

## 遗留限制

- 12.7 的课程判题以确定性的纯函数契约为主，尚未接入完整 HTTP 黑盒故障服务。
- 12.5 使用 Mock Token 验证课程边界，真实 OIDC Provider 和密钥轮换服务未接入。
- 12.6 课内 mock 签名用于演示策略边界，生产 HMAC 实现位于独立策略 crate。
- 未验证真实企业身份供应商、真实企业系统、真实模型、Windows/Linux 桌面、Safari 和移动真机。
- 本地 Cargo 首次下载曾受默认缓存目录权限限制，隔离 `CARGO_HOME` 后已完成验证。
