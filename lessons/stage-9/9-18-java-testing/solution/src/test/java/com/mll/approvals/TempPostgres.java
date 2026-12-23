package com.mll.approvals;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 测试用的临时 PostgreSQL，第一次用到时启动，整个测试进程共用一个。
 * 它盯着一根通到这里的管道，测试进程结束、管道断开，它就把自己和数据一起删掉。
 */
final class TempPostgres {
    private static final Process PROCESS;
    private static final URI ADDRESS;

    static {
        try {
            PROCESS = new ProcessBuilder("node", script().toString(), "postgres")
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
            var output = new InputStreamReader(PROCESS.getInputStream(), StandardCharsets.UTF_8);
            String address = new BufferedReader(output).readLine();
            if (address == null) {
                throw new IllegalStateException("临时的 PostgreSQL 没有起来，运行 pnpm lesson doctor 看缺什么");
            }
            ADDRESS = URI.create(address);
        } catch (IOException e) {
            throw new IllegalStateException("临时的 PostgreSQL 没有起来", e);
        }
    }

    private TempPostgres() {}

    static String url() {
        return "jdbc:postgresql://" + ADDRESS.getHost() + ":" + ADDRESS.getPort() + ADDRESS.getPath();
    }

    static String user() {
        return ADDRESS.getUserInfo().split(":", 2)[0];
    }

    static String password() {
        return ADDRESS.getUserInfo().split(":", 2)[1];
    }

    /** 启动脚本在课程仓库里，从当前目录一层层往上找。 */
    private static Path script() {
        for (Path dir = Path.of("").toAbsolutePath(); dir != null; dir = dir.getParent()) {
            Path script = dir.resolve("packages/lesson-kit/src/services/cli.ts");
            if (Files.exists(script)) return script;
        }
        throw new IllegalStateException("没有找到课程仓库，在 workspace/9.18 里运行 mvn test");
    }
}
