package demo;

import org.testcontainers.DockerClientFactory;

final class Docker {
    static final String SKIPPED = "没有连上 Docker，跳过了容器测试。先打开 Docker Desktop，或者在 Linux 上启动 docker 服务，再运行一次";

    private Docker() {}

    static boolean available() {
        return DockerClientFactory.instance().isDockerAvailable();
    }
}
