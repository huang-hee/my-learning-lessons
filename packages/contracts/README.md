# Stage 12 公共契约

`@mll/contracts` 保存第十二批跨服务共用的 TypeScript 类型和 JSON Schema。

这里仅放协议层定义：请求上下文、错误响应、事件信封和幂等请求。领域服务的数据模型和业务实现各自维护，跨服务通过这些契约传递 `requestId`、`runId`、`tenantId`、`traceparent` 和 `idempotencyKey`。

Agent Core 和 Realtime Gateway 的既有规格继续作为各自服务的权威协议。Stage 12 的契约只能扩展适配层字段，不能改变已有规格的字段语义。
