# Agent Core Java 参考实现

这是 Java 21 + Maven 的参考入口。`Main` 负责 Java 进程的启动、环境变量传递和优雅停止，并复用统一 Agent Core 规格实现的 HTTP 服务。服务端口、`API_KEYS`、`DB_PATH`、模型地址等配置沿用 [`spec/README.md`](../spec/README.md)。

```bash
mvn package
java -jar target/agent-core-java-1.jar
```

契约测试通过 `agent-core.json` 启动服务。课程示例使用打包后的 jar，构建产物不提交。
