package com.mll.sessions;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.Writer;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 判题用的临时 PostgreSQL。标准输入这根管道关掉时它自己收尾，所以不用管这个进程怎样结束。 */
final class JudgeDatabase {
    record Address(String url, String user, String password) {
        Connection connect() throws SQLException {
            return DriverManager.getConnection(url, user, password);
        }
    }

    private final Writer input;
    private final BufferedReader output;
    final Address main;

    private JudgeDatabase(Process process) throws IOException {
        input = process.outputWriter(StandardCharsets.UTF_8);
        output = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
        String address = output.readLine();
        if (address == null) throw environment("判题要用一个临时的 PostgreSQL，它没有起来", null);
        main = address(address);
    }

    static JudgeDatabase start() {
        Path repo = Path.of(System.getenv("MLL_JUDGE_TESTS")).resolve("../../../..").normalize();
        Path cli = repo.resolve("packages/lesson-kit/src/services/cli.ts");
        try {
            return new JudgeDatabase(new ProcessBuilder("node", cli.toString(), "postgres")
                    .redirectError(ProcessBuilder.Redirect.INHERIT)
                    .start());
        } catch (IOException e) {
            throw environment("判题要用一个临时的 PostgreSQL，它没有起来", e);
        }
    }

    /** 问题出在这台电脑上，不在练习里：记下来，由 judge.mjs 按判题环境的问题报告。 */
    private static IllegalStateException environment(String problem, IOException cause) {
        try {
            Files.writeString(Path.of(System.getenv("MLL_JUDGE_ENVIRONMENT")), problem);
        } catch (IOException e) {
            e.printStackTrace();
        }
        return new IllegalStateException(problem, cause);
    }

    /** 另建一个空的库。 */
    synchronized Address create() throws IOException {
        input.write("{\"id\":1,\"op\":\"createDatabase\"}\n");
        input.flush();
        String reply = output.readLine();
        Matcher url = Pattern.compile("\"url\":\"([^\"]+)\"").matcher(String.valueOf(reply));
        if (!url.find()) throw new IllegalStateException("建不了新的库：" + reply);
        return address(url.group(1));
    }

    private static Address address(String text) {
        URI uri = URI.create(text);
        String[] user = uri.getUserInfo().split(":", 2);
        return new Address(
                "jdbc:postgresql://" + uri.getAuthority().substring(uri.getRawUserInfo().length() + 1) + uri.getPath(),
                user[0],
                user.length > 1 ? user[1] : "");
    }
}
