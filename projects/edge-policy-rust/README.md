# Edge Policy Rust

Rust Edge Gateway 使用的策略库与边车。策略库提供可从 HTTP 中间件和边车复用的校验函数，限流和 Webhook 重放检测使用进程内状态。

## 能力

- `RequestContext` 统一保存 request、subject、tenant、scope 和 trace 上下文
- 请求体、请求头和 Origin 白名单校验
- 请求 ID、租户、主体和 Scope 的格式校验，空的或畸形的身份一律拒绝
- Scope 与租户一致性判断
- 固定窗口限流，按成员和租户两层计数，并返回剩余次数和重试等待时间
- Webhook `HMAC-SHA256` 签名生成、校验和时间窗口内的重放检测
- 统一 `PolicyResult` 代码，便于 Edge 转换成 HTTP 403、413、429 或 401
- 审计字段生成，避免策略层丢失 requestId、tenantId 和 traceparent

Edge Gateway 负责把 HTTP 请求转换为策略输入，再把 `PolicyResult` 映射成公开响应。策略库只处理策略所需的数据，业务资源归属和审批状态由 BFF 或领域服务判断。Sidecar 的内部 HTTP 端点假定只允许 Edge 通过受控内部网络访问，身份真实性由 Edge 的鉴权中间件提供，Sidecar 本身不签发身份。

## 启动与停机

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `POLICY_HOST` | `127.0.0.1` | 监听地址，可以是 IP 或主机名 |
| `POLICY_PORT` | `4071` | 监听端口，`0` 由系统分配，实际地址输出到标准错误 |
| `ALLOWED_ORIGINS` | 空 | 逗号分隔的来源白名单，写成小写的 `协议://主机[:端口]`，不带路径 |
| `POLICY_WEBHOOK_SECRET` | 空 | Webhook 签名密钥，为空时验签一律返回 401 |

限流的变量见下文。只有空白的值按没有配置处理。值不合法时不启动，在标准错误写明是哪个变量，以退出码 1 结束。

收到 SIGTERM 或 SIGINT 后不再接受新连接，等在途请求处理完，最多 3 秒，以退出码 0 结束。

## Web/JSON 契约

`contracts/policy-request.json` 和 `contracts/policy-response.schema.json` 定义策略边车的最小输入输出。HTTP 接入层可以使用 `POST /internal/policy/check`，请求体遵循 request 样例，响应通过 JSON Schema 校验。

### 身份

最先检查上下文里的身份。任何一项不符合下表，就返回 `403`，`code` 为 `identity_invalid`，不计入限流额度，审计字段原样带回收到的值。

| 字段 | 要求 |
| --- | --- |
| `requestId` | 去掉空白后不为空 |
| `tenantId` | 1～128 个可见 ASCII 字符，不含逗号 |
| `subjectId` | 1～128 个字符，首尾没有空白，不含控制字符和零宽等不可见字符 |
| `scopes` 的每一项 | 非空，只含可见 ASCII 字符 |

这一步不能省给调用方做。资源的租户通常也取自同一份上下文，租户为空时两边都是空字符串，租户一致性检查会得到「相同」。值不做修剪，因为下游按原值划分数据，`acme` 和 `acme ` 是两个租户。大小写不同也是不同的租户。

请求体缺少字段或类型不对时返回 `422`，不是合法 JSON 时返回 `400`，两者都没有策略结论，调用方必须当作拒绝处理。

### 限流

身份有效的请求先计入成员额度，再做权限、租户、Origin 和请求体长度检查，全部通过后才计入租户额度。任何一层用完都返回 `429`，`code` 为 `rate_limited`，`retryAfterSeconds` 是距离下一个窗口的秒数。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `POLICY_RATE_LIMIT` | `60` | 每个窗口内，同一租户全部成员合计允许的请求数，至少为 1 |
| `POLICY_SUBJECT_RATE_LIMIT` | 租户额度的一半，向上取整 | 每个窗口内，租户里每个成员允许的请求数，被拒绝的请求也计入 |
| `POLICY_RATE_WINDOW_SECONDS` | `60` | 窗口长度，单位为秒，至少为 1 |

没有权限的成员只能用完自己的额度，不影响同事。租户只有一个成员时，把两个额度设成相同的值。

### Webhook 验签

向边车发送 `POST /internal/webhook/verify`，启动边车时通过 `POLICY_WEBHOOK_SECRET` 注入签名密钥。请求头 `x-webhook-timestamp` 使用十进制 Unix 秒，签名输入是该时间戳、`.` 和原始请求体字节。`x-webhook-signature` 使用 `sha256=<64 位十六进制>`，十六进制字母允许大小写。时间戳与服务器时钟最多相差 300 秒，含边界。

| 状态码 | 含义 |
| --- | --- |
| `200` | 验签通过，首次收到此签名 |
| `409` | 同一有效签名已经通过验签 |
| `401` | 密钥未配置、请求头无效、时间戳超出窗口、时钟回退或签名不匹配 |
| `413` | 请求体超过 1 MiB |
| `503` | 重放缓存容量已满或无法使用 |

通过验签的签名保留到其时间戳加 300 秒的边界。缓存最多保存 10,000 条有效记录，容量满时拒绝新的有效签名，已有记录按时间过期。缓存只在单个边车进程内生效，重启后清空。该端点只负责验签，业务处理仍需独立的幂等控制。

## 本地验证

```bash
CARGO_HOME=/private/tmp/mll-cargo-policy cargo test --manifest-path projects/edge-policy-rust/Cargo.toml
CARGO_HOME=/private/tmp/mll-cargo-policy cargo clippy --manifest-path projects/edge-policy-rust/Cargo.toml --all-targets -- -D warnings
```
