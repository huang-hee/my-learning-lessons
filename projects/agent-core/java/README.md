# Agent 服务核心：Java 参考实现

按 `../spec/README.md` 实现。Spring Boot 3、Java 21 虚拟线程；存储用 SQLite（`JdbcClient` + Flyway），鉴权用 Spring Security，模型请求用 JDK 自带的 `HttpClient`。

```bash
pnpm mock-llm                                    # 另开一个终端启动模拟模型
cd projects/agent-core/java
mvn package                                      # 编译、跑单元测试和集成测试、打包
java -jar target/agent-core-java.jar --API_KEYS=demo-key   # 监听 http://127.0.0.1:4020
```

配置可以用环境变量，也可以像上面这样写成 `--名字=值`。契约测试在仓库根目录运行，用的是打好的 JAR，改了代码要先重新打包：

```bash
mvn -q -f projects/agent-core/java/pom.xml -Dmaven.test.skip=true package
pnpm contract --target projects/agent-core/java
```

## 目录

都在 `src/main/java/com/mll/agentcore/` 下：

| 位置 | 职责 |
| --- | --- |
| `AgentCoreApplication.java` | 启动、退出 |
| `config/` | 从环境变量读取配置；数据源、`HttpClient`、监听地址；启动失败时的说明 |
| `db/` | 独占数据文件（`<DB_PATH>.lock`） |
| `domain/` | 任务、事件、消息等数据的定义，和不依赖框架的小工具 |
| `store/` | 每张表的读写，只做数据存取 |
| `events/` | 事件的唯一写入口（先落库再推送、终态只有一个）；给在线连接的通知 |
| `service/` | 发起任务、取消、确认工具调用；每个方法一个事务 |
| `runner/` | 执行器：请求模型、处理工具调用、等待确认、重启恢复 |
| `llm/` | 读取 SSE、拼接流式分片、请求模型 |
| `tool/` | 内置工具和四则运算解析器 |
| `web/` | 控制器、事件流、鉴权、跨域、错误响应 |

建表语句在 `src/main/resources/db/migration/`，启动时由 Flyway 执行。

- 默认只监听 `127.0.0.1`；在容器里运行时设置 `HOST=0.0.0.0`。
- 同一个数据文件同时只能有一个实例。再开一个实例时，换端口并指定另一个数据文件，如 `--PORT=4021 --DB_PATH=data/agent-core-4021.db`。
- 同时最多 1000 条连接（`application.yml` 里的 `max-connections`），一条事件流占一条。要调大时，把 `AgentCoreApplication` 里的载体线程数一起调大。

关键代码用 `// region 名字` … `// endregion 名字` 标出，课文按区域名引用。
