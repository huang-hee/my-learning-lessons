package com.mll.notify;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/** 判题用的临时 PostgreSQL 和 Redis。标准输入这根管道关掉时它们自己收尾，所以不用管这个进程怎样结束。 */
final class JudgeServices {
    /** 握着管道，不让它们被回收。 */
    private static final List<Process> RUNNING = new ArrayList<>();

    static final String REDIS_URL;
    static final String JDBC_URL;
    static final String DB_USER;
    static final String DB_PASSWORD;

    static {
        // 两个一起启动，再等它们各自打印地址
        Process redis = launch("redis");
        Process postgres = launch("postgres");
        REDIS_URL = address("redis", redis);
        URI uri = URI.create(address("postgres", postgres));
        String[] user = uri.getUserInfo().split(":", 2);
        JDBC_URL = "jdbc:postgresql://"
                + uri.getAuthority().substring(uri.getRawUserInfo().length() + 1)
                + uri.getPath();
        DB_USER = user[0];
        DB_PASSWORD = user.length > 1 ? user[1] : "";
    }

    private JudgeServices() {}

    private static Process launch(String kind) {
        Path repo = Path.of(System.getenv("MLL_JUDGE_TESTS")).resolve("../../../..").normalize();
        Path cli = repo.resolve("packages/lesson-kit/src/services/cli.ts");
        try {
            Process process = new ProcessBuilder("node", cli.toString(), kind)
                    .redirectError(ProcessBuilder.Redirect.INHERIT)
                    .start();
            RUNNING.add(process);
            return process;
        } catch (IOException e) {
            throw new IllegalStateException("临时的 " + kind + " 没有起来", e);
        }
    }

    private static String address(String kind, Process process) {
        try {
            String url = new BufferedReader(
                            new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))
                    .readLine();
            if (url == null) throw new IllegalStateException("临时的 " + kind + " 没有起来");
            return url;
        } catch (IOException e) {
            throw new IllegalStateException("临时的 " + kind + " 没有起来", e);
        }
    }
}
