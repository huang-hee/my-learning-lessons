package com.mll.lesson;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** 导入 data/ 里的会话，除了 travel 都有问题。 */
public final class Main {
    private Main() {}

    public static void main(String[] args) {
        Path data = Path.of("data");
        SessionReader reader = new SessionReader(id -> Files.newBufferedReader(data.resolve(id + ".txt")));
        Importer importer = new Importer(reader, new PrintingStore());

        System.out.println("第 1 幕：逐个导入，坏的不影响好的");
        for (ImportResult result : importer.importAll(List.of("travel", "offline", "missing", "broken"))) {
            System.out.println("  => " + result);
        }

        System.out.println("第 2 幕：日志里的完整堆栈");
        try {
            reader.load("broken");
        } catch (AgentException e) {
            e.printStackTrace(System.out);
        }
    }
}
