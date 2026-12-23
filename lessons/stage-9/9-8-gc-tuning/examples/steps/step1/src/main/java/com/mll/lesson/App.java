package com.mll.lesson;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

/** 另起一个 Java 进程，用 jvm.options 里的参数运行 Service，再读它的 GC 日志。 */
public final class App {
    private App() {}

    public static void main(String[] args) throws IOException, InterruptedException {
        Path log = Path.of("target", "app-gc.log");
        Files.deleteIfExists(log);
        List<String> command =
                List.of(
                        Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                        "@jvm.options",
                        "-Xlog:gc:file=" + log,
                        "-cp",
                        Path.of("target", "classes").toString(),
                        Service.class.getName());
        int code = new ProcessBuilder(command).inheritIO().start().waitFor();
        System.out.println("进程退出码 " + code);
        if (!Files.exists(log)) return;
        try (Stream<String> lines = Files.lines(log)) {
            List<GcLog.Pause> pauses = GcLog.pauses(lines);
            GcLog.Summary summary = GcLog.summarize(pauses);
            System.out.printf(
                    "停顿 %d 次，其中 Full GC %d 次，共 %.0f 毫秒，最长 %.1f 毫秒%n",
                    summary.pauses(),
                    summary.fullPauses(),
                    summary.totalMillis(),
                    summary.maxMillis());
            pauses.stream().skip(Math.max(0, pauses.size() - 3)).forEach(System.out::println);
        }
    }
}
