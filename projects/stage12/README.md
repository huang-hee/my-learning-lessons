# Stage 12 工程骨架

`compose.yaml` 只提供 Stage 12 本地开发所需的 PostgreSQL 和 Redis。业务服务在对应课程中逐步加入，服务健康检查必须作为 Compose 的 `depends_on` 条件。

默认端口使用 55432 和 56379，避免占用常见的本机 PostgreSQL 和 Redis 端口。密码只用于本地课程环境，生产部署必须改为外部 secret。
