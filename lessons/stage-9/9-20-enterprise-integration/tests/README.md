判题先编译 `solution`，再启动其 JDK `HttpServer`，用本地 `HttpClient` 调用端点。测试覆盖登记回调地址、授权码客户端绑定和错误交换不提前消费、审批幂等与 JSON 转义、HTTP 方法、Webhook 事件去重和签名响应。测试不通过静态源码 contains 判定实现。
