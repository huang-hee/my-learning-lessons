package com.mll.lesson;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/** 示例程序：启动两次，第二次能搜到第一次存下的笔记。 */
@SpringBootApplication
@ConfigurationPropertiesScan
public class App {
    public static void main(String[] args) throws IOException {
        Files.deleteIfExists(Path.of("target/notes.txt")); // 每次从头演示

        System.out.println("第一幕：启动，存一条笔记，再搜索");
        start(
                args,
                List.of(
                        new ToolCall("save_note", "预算 三万"),
                        new ToolCall("search_notes", "预算")));

        System.out.println("第二幕：重新启动，搜索上次关闭时写进文件的笔记");
        start(args, List.of(new ToolCall("search_notes", "次工具")));
    }

    private static void start(String[] args, List<ToolCall> calls) {
        try (var context = SpringApplication.run(App.class, args)) {
            System.out.println("  工具：" + context.getBean(ToolRegistry.class).names());
            for (String line : context.getBean(AgentRunner.class).run(calls)) {
                System.out.println("  " + line);
            }
            System.out.println("  审计：" + context.getBean(AuditLog.class).entries());
        }
    }
}
