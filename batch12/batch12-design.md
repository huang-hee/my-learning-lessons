# 第十二批设计：企业智能运营工作台

## 1. 批次定位

第十二批是第 8～11 阶段能力的产品级装配，不重新实现已有 Agent Core、工作台、RAG、Tauri、Java 集成和 Go 执行器。主线产品为企业智能运营工作台，包含 Web 主应用、Tauri 桌面端、Rust Edge Gateway、Node BFF 与实时网关，以及 Python、Go、Java 三类领域微应用。

第十二批的核心架构决定如下：

- Rust 同时承担平台边界和桌面本地能力。
- Rust Edge Gateway 位于所有外部 HTTP 请求的入口，负责鉴权执行、限流、请求校验、策略判断和审计上下文。
- Node BFF 负责业务编排、会话、运行状态、Agent Core 接入和实时事件入口。
- Python 负责知识库、RAG、引用、拒答和 Agent 计划。
- Go 负责长任务、并发 worker、取消、超时、重试和死信。
- Java 负责企业审批、工单、OAuth、Webhook 和外部系统映射。
- Rust/Tauri 负责桌面文件能力、命令代理、离线队列和本地权限。
- 各服务通过 API、SSE、WebSocket、事件和 JSON Schema 协作，禁止跨服务直接读写业务表。

## 2. 产品主线

### 2.1 主应用

React/TypeScript 工作台提供统一导航和产品入口：

- 工作区与租户切换
- Agent 项目和版本
- 知识库导入与检索调试
- 会话、运行记录和事件时间线
- 工具审批和任务回放
- 企业连接器与 Webhook 投递
- 服务拓扑、限额、告警和故障演练

主应用只调用 Rust Edge Gateway 的公开 API，不直接访问 Python、Go、Java 或内部数据库。

### 2.2 微应用和数据拥有权

| 微应用 | 主要语言 | 数据拥有权 | 允许的依赖 |
| --- | --- | --- | --- |
| Edge Gateway | Rust/Axum | 无业务事实，拥有短期票据和策略缓存 | Identity/JWKS、Redis、策略配置 |
| BFF/Realtime | Node/TypeScript | workspace、session、message、run、event、approval、audit | Agent Core、Redis、PostgreSQL |
| Knowledge Service | Python | document、collection、chunk、retrieval index、citation | 对象存储、pgvector、任务队列 |
| Task Runner | Go | execution、attempt、worker lease、执行日志 | Redis/队列、对象存储 |
| Enterprise Adapter | Java | connector、外部资源映射、同步游标、重试记录 | 模拟企业系统、Webhook、PostgreSQL |
| Desktop Core | Rust/Tauri | device、local cache、offline queue | 本地 SQLite、文件系统、Edge API |

PostgreSQL 可以在本地由一个实例承载多个 schema，但每个 schema 只有一个服务拥有写权限。Redis 只保存队列、限流计数、短期状态和跨实例通知，不保存业务事实。

## 3. 依赖方向

```text
Web / Tauri Desktop
        │
        ▼
Rust Edge Gateway
  鉴权、限流、策略、审计上下文
        │
        ▼
Node BFF + Realtime Gateway
  业务编排、Agent Core、SSE/WS、运行状态
        │
 ┌──────┼──────────┬───────────┐
 ▼      ▼          ▼           ▼
Python  Go         Java        Rust Desktop Core
知识/RAG 任务执行   企业集成     本地能力和离线同步
```

跨服务请求统一传递：

- `requestId` 用于一次请求链路
- `runId` 用于一次 Agent 运行和相关任务
- `idempotencyKey` 用于创建任务、Webhook 和离线重放
- `traceparent` 用于分布式追踪
- `tenantId` 和 `subjectId` 用于租户与用户上下文

Rust Edge 只做身份真实性、基础策略和资源保护。工作区归属、资源权限、工具审批和业务状态由 Node 领域层判断。身份签发由外部 OIDC 或课程 Mock Identity Provider 完成，Rust 不实现完整身份提供商。

## 4. 课程分组

### G0 产品边界与公共契约

完成后，所有后续服务拥有相同的领域模型、事件信封和本地启动方式。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.1 | 产品场景与非功能目标 | 三条业务流、角色、SLO、成本和验收口径 | product brief、用户旅程、SLO 表 |
| 12.2 | 上下文图与数据拥有权 | 主应用、Edge、BFF、知识、执行、企业、桌面边界 | context map、依赖矩阵、数据 ownership 表 |
| 12.3 | API、事件与工程骨架 | OpenAPI、JSON Schema、错误模型、幂等、事件版本、Compose、健康检查 | `packages/contracts`、服务骨架、Compose 基础环境 |

前置依赖：第 8～11 阶段已发布课程。后续所有分组依赖 G0 的契约版本。

### G1 Rust Edge Gateway 与安全平台

这是第十二批的底层主线，必须先于真实业务联调稳定。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.4 | Axum Edge Gateway | 路由、提取器、Tower 中间件、健康检查、统一错误 | Rust Edge 可启动服务 |
| 12.5 | 鉴权与租户上下文 | API Key、JWT/OIDC、JWKS 缓存、Issuer/Audience、Scope、租户上下文 | `AuthContext`、鉴权中间件、Mock Identity Provider |
| 12.6 | 限流与策略边车 | 速率限制、并发限制、请求体大小、Origin、Webhook 签名、敏感操作策略 | Rust Policy Sidecar、策略契约、拒绝原因 |
| 12.7 | Edge 契约与故障测试 | 密钥轮换、缓存失效、重放、超时、降级、审计和 Trace 传递 | 黑盒契约测试、JUnit 报告、故障矩阵 |

前置依赖：G0。G1 内部按 12.4 → 12.5 → 12.6 → 12.7 顺序执行。

鉴权边界固定为：Rust 校验身份和基础权限，Node 判断业务资源归属与操作权限。不得把完整 OIDC Provider、MFA、用户注册和同意管理塞进本批。

### G2 Node BFF、Agent Core 与主应用

G1 的公开接口稳定后进入真实业务入口。Node 可以在 G1 完成前使用 Mock Edge 并行开发。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.8 | Node BFF 与业务入口 | 工作区、会话、运行、审批 API，统一请求上下文 | BFF HTTP API |
| 12.9 | Agent Core 与工具审批 | 发起任务、幂等、SSE 事件、取消、人工确认、持久化 | Agent Core 适配器和审批流程 |
| 12.10 | Realtime Gateway 总装 | WebSocket 多订阅、SSE 上游、seq、断线续传、慢客户端、Redis 多实例 | 实时网关与契约测试 |
| 12.11 | Web 工作台与运行时间线 | 主应用 Shell、会话、引用、审批、任务回放、失败恢复 | React 主应用纵向切片 |

前置依赖：G0。12.8～12.10 可以并行使用 Mock 服务，12.11 依赖 BFF 和实时事件契约。

### G3 Python 知识与 Agent 编排

G0 契约冻结且 Node 提供 Mock Knowledge API 后可并行开发，最终接入 G2。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.12 | 文档摄取流水线 | 上传、解析、切分、索引、失败重试、版本和回滚 | Knowledge Service |
| 12.13 | 检索、引用与拒答 | 混合检索、`sourceId`、引用范围、无证据拒答 | 带引用的回答 API |
| 12.14 | Agent 计划与工具调用 | 计划、工具 schema、审批状态、参数修改、受控副作用 | Python 编排适配器 |
| 12.15 | RAG 评测与回归门禁 | 评测集、命中率、拒答率、成本、回归报告 | 评测脚本和 CI 门禁 |

前置依赖：G0、G2 的 Knowledge API 契约。12.12 与 12.16 可在 Mock BFF 上并行开发，最终由 12.14 接入真实运行链路。

### G4 Go 任务执行器

G0 契约冻结后可与 G3、G5 并行开发。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.16 | 任务模型、队列与幂等 | job、execution、attempt、lease、幂等键和资源限额 | Task Runner API |
| 12.17 | Worker、取消、重试与死信 | goroutine、context、超时、重试退避、DLQ、日志 | 可取消的执行器 |
| 12.18 | BFF 调用与可观测执行 | Node 调用 Go、run/job 关联、Trace、进度事件和结果回放 | Go 端到端集成切片 |

前置依赖：G0、12.8 的任务 API。12.16 和 12.17 可以并行，12.18 依赖两者完成。

### G5 Java 企业集成

G0 契约冻结后可与 G3、G4 并行开发。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.19 | 连接器与企业身份 | OAuth、审批系统、工单/CRM 映射、权限边界 | Java Connector Service |
| 12.20 | 事务、outbox 与 Webhook | 事务边界、重复消费、签名、失败重试和死信 | 可靠事件投递 |
| 12.21 | 审批、重放与审计 | 企业审批状态映射、Webhook 重放、外部系统不可用恢复 | 企业集成纵向切片 |

前置依赖：G0、G2 的 approval/event 契约。12.19 与 12.20 可以并行，12.21 依赖两者完成。

### G6 Rust Desktop、跨服务合成与发布

G3、G4、G5 的契约和实现通过后进入最终合成。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.22 | Tauri 本地核心与离线同步 | 文件/命令权限、设备身份、SQLite 缓存、离线队列、冲突处理 | 桌面端本地代理 |
| 12.23 | 一致性、安全与可观测性 | 事件顺序、补偿、审计、租户隔离、Trace、指标、成本 | 三条业务流完整链路 |
| 12.24 | 故障演练、部署与复盘 | 断线、重复、超时、慢客户端、重启、回滚、容量和成本报告 | CI/CD、演练记录、最终作品集 |

前置依赖：G1、G2、G3、G4、G5。G6 必须串行收口，避免各服务同时改变公共事件契约。

### G7 租户、工作区与 Agent 版本

在同一台工作台上，晴川商旅和海岬商贸都有「运营中心」。两个名称相同的工作区不能互相读出会话。晴川商旅的差旅核对助手发布 v2 后，旧版正在等待的审批仍须遵守 v1 的指令和工具限制。这两个问题分别由资源归属和运行快照解决。

| 编号 | 课程 | 重点 | 产物 |
| --- | --- | --- | --- |
| 12.25 | 租户授权与工作区隔离 | 可信授权、个人工作区、同名资源与越权检查 | 个人工作区服务与授权判题 |
| 12.26 | Agent 项目与版本发布 | 草稿修订、不可变版本、生效指针与运行快照 | Agent 版本服务与运行版本记录 |
| 12.27 | 工作区切换与运行回放 | 旧响应、订阅清理、工作区重访和历史回放 | 可切换工作区和回看历史运行的 React 示例 |

12.25 承接 12.5 和 12.8。12.26 将 12.9 的创建流程接到已验证的工作区，12.27 把版本记录接回 12.11 的工作台。Tauri 沿用 12.22 的本地队列，在同一身份有权使用的各个工作区核对回执。详见[双端原型和验收步骤](g7-walk.md)。

## 5. 总体依赖顺序

```text
G0 产品与契约
 │
 ├── G1 Rust Edge Gateway
 │      │
 │      └── G2 Node BFF + Realtime + Web
 │                         │
 ├────┬───────────────┬───┘
 G3 Python          G4 Go          G5 Java
 知识/RAG           任务执行        企业集成
 └────┴───────────────┴──────┐
                             ▼
                    G6 Rust Desktop
                    跨服务合成与发布
                             │
                             ▼
                    G7 工作区与版本
                    归属、发布与回放
```

推荐派工顺序：

1. 先完成 G0，冻结 `packages/contracts`。
2. G1 作为平台底座先走查，12.4～12.7 不通过不接入真实业务。
3. G2 使用 Mock 服务先完成 BFF、实时网关和主应用纵向切片。
4. G3、G4、G5 在契约稳定后并行实现。
5. 各微应用分别通过组件契约后，再进入 G6。
6. G6 合成业务流并验证故障恢复和发布。
7. G7 核对旧数据迁移、跨空间隔离和版本切换，再用已发布的助手验收新旧运行。

## 6. 分层验收

每节课程都需要保留独立证据：

- 组件契约：单服务 OpenAPI、JSON Schema、状态码和事件顺序
- 适配器契约：Edge 到 BFF、BFF 到 Agent Core、网关到 SSE 的转换
- 集成场景：主应用创建任务、知识检索、审批、Go 执行、Java 回调、桌面同步
- 非功能：幂等、限流、取消、断线续传、慢客户端、重启恢复、优雅退出和指标

发布前核对以下四条端到端流程：

1. 文档上传 → 摄取 → 检索 → 带引用回答 → 无证据拒答
2. Agent 计划 → 人工审批 → Go 执行 → 取消/重试 → 运行回放
3. Java Webhook → 失败进入死信 → 重放 → Rust 桌面端断网恢复 → 审计完整
4. 租户授权 → 个人工作区 → 发布助手 → 新运行固定版本 → 回退 → 旧运行按原版回放

## 7. UI 与 Figma 范围

新增页面继续复用现有 Web/Tauri 工作台 Shell，并在同一份 Figma 中补充：

- 登录、权限不足、会话过期和限流提示
- 租户与个人工作区切换、Agent 项目与版本页、运行快照
- 知识库导入、检索调试和引用详情
- 运行时间线、审批和任务回放
- 企业连接器、Webhook 投递和死信重放
- 服务拓扑、限额、告警和故障演练
- 桌面离线草稿、同步状态和冲突处理

每个微应用覆盖 loading、empty、success、error、retry、permission-disabled 六种状态。新 UI 先更新 Figma，再同步站点和应用。

## 8. 范围限制

- 真实模型、真实企业系统和真实身份供应商使用 Mock LLM、Mock Webhook、Mock OIDC 和 MinIO 保证可重复验收。
- Rust 不实现完整身份提供商，不拥有业务事实表。
- Redis 不作为事件唯一来源，事件事实保存在领域服务的数据层。
- 端口、依赖版本和容器镜像在实现前按本地源码、自述和当前占用情况重新核对，不在设计阶段冻结未经验证的数值。
- Stage 12 设计完成后，课程总表仍保持现有状态，待逐组实现、走查、修复和授权发布后再改为 `published`。
