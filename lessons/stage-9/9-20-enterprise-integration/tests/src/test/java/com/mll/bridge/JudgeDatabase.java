package com.mll.bridge;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import mll.lessonkit.Grade;

/** 判题用的临时 PostgreSQL。标准输入这根管道关掉时它自己收尾，所以不用管这个进程怎样结束。 */
final class JudgeDatabase {
    /** 一直拿着它：被回收时管道会关掉，数据库就停了。 */
    private final Process process;

    final String url;
    final String user;
    final String password;

    private JudgeDatabase(Process process) throws IOException {
        this.process = process;
        String address = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))
                .readLine();
        if (address == null) throw Grade.environment("判题要用的临时 PostgreSQL 没有起来");
        URI uri = URI.create(address);
        String[] info = uri.getUserInfo().split(":", 2);
        url = "jdbc:postgresql://" + uri.getAuthority().substring(uri.getRawUserInfo().length() + 1) + uri.getPath();
        user = info[0];
        password = info.length > 1 ? info[1] : "";
    }

    static JudgeDatabase start() {
        Path repo = Path.of(System.getenv("MLL_JUDGE_TESTS")).resolve("../../../..").normalize();
        Path cli = repo.resolve("packages/lesson-kit/src/services/cli.ts");
        try {
            return new JudgeDatabase(new ProcessBuilder("node", cli.toString(), "postgres")
                    .redirectError(ProcessBuilder.Redirect.INHERIT)
                    .start());
        } catch (IOException e) {
            throw Grade.environment("判题要用的临时 PostgreSQL 没有起来：" + e.getMessage());
        }
    }

    /** 判题自己的连接，不从练习的连接池里借。 */
    Connection connect() throws SQLException {
        return DriverManager.getConnection(url, user, password);
    }
}
