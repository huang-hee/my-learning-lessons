package com.mll.grade;

import com.mll.lesson.AgentRunner;
import com.mll.lesson.App;
import com.mll.lesson.AuditLog;
import com.mll.lesson.Audited;
import com.mll.lesson.NoteStore;
import com.mll.lesson.Tool;
import com.mll.lesson.ToolCall;
import com.mll.lesson.ToolRegistry;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BrokenBarrierException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.NoSuchBeanDefinitionException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;

@SpringBootTest(
        classes = {App.class, GradeSpringTest.ExtraTools.class},
        properties = "notes.file=target/grade/shared.txt")
class GradeSpringTest {
    /** 判题另外放进容器的两个工具，和一个带 @Audited 方法的 Bean。 */
    @TestConfiguration
    static class ExtraTools {
        @Bean
        Tool gradeEcho() {
            return new GradeTool("grade_echo");
        }

        @Bean
        Tool gradeUpper() {
            return new GradeTool("grade_upper");
        }

        @Bean
        GateTool gradeGate() {
            return new GateTool();
        }

        @Bean
        GradeService gradeService() {
            return new GradeService();
        }
    }

    static class GradeTool implements Tool {
        private final String name;

        GradeTool(String name) {
            this.name = name;
        }

        @Override
        public String name() {
            return name;
        }

        @Override
        public String run(String input) {
            return "回声 " + input;
        }
    }

    /**
     * 两次运行都调用到这里才一起往下走：甲一等乙一，甲二等乙二。一次运行里的几个工具可以同时调用，
     * 不分开的话，甲一、甲二会互相等到，两次运行在排队也看不出来。
     * 一直只有一次运行进来时，等 3 秒就放行，并记下没有等到，后面的不再等。
     * 单条用例限时 20 秒（见 lesson.json），3 秒的窗口是给慢机器留的余量。想再放宽，
     * runLogIsPerRun 里的 join(5000) 和「一次等 3 秒」要一起改，join 要比窗口长。
     */
    static class GateTool implements Tool {
        private final Map<String, CyclicBarrier> pairs = Map.of("一", new CyclicBarrier(2), "二", new CyclicBarrier(2));
        volatile boolean missed;

        @Override
        public String name() {
            return "grade_gate";
        }

        @Override
        public String run(String input) {
            try {
                if (!missed) pairs.get(input.substring(input.length() - 1)).await(3, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (BrokenBarrierException | TimeoutException e) {
                missed = true;
            }
            return "回声 " + input;
        }
    }

    static class GradeService {
        /** 参数写着要等多少毫秒。 */
        @Audited
        public String slow(ToolCall call) {
            try {
                Thread.sleep(Long.parseLong(call.input()));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "做完了";
        }

        @Audited
        public String broken(ToolCall call) {
            throw new IllegalStateException("CRM 返回 500");
        }

        public String plain(ToolCall call) {
            return "没有审计";
        }
    }

    @Autowired ApplicationContext context;

    @Test
    @DisplayName("容器收齐全部工具并按名字查找，不认识的名字抛出 IllegalArgumentException")
    void collectsTools() {
        ToolRegistry registry = bean(context, ToolRegistry.class);
        Collection<String> names = registry.names();
        for (String name : List.of("search_notes", "save_note", "grade_echo", "grade_upper")) {
            Grade.check(
                    names.contains(name),
                    "练习里有 search_notes、save_note 两个工具，判题另外往容器里放了 grade_echo、grade_upper，names() 里少了 " + name,
                    "包含 " + name,
                    names);
        }
        Tool echo = registry.find("grade_echo");
        Grade.equal("find(\"grade_echo\") 找到的工具不对", "回声 x", echo == null ? null : echo.run("x"));
        Grade.throwsException(
                IllegalArgumentException.class, "find 一个不存在的工具", () -> registry.find("no_such_tool"));
    }

    @Test
    @DisplayName("每次运行用一个新的 RunLog，记录不会混在一起；几次运行要能同时往下执行，不能靠加锁让它们排队")
    void runLogIsPerRun() throws InterruptedException {
        AgentRunner runner = bean(context, AgentRunner.class);
        List<String> first = runner.run(List.of(echo("第一次甲"), echo("第一次乙")));
        List<String> second = runner.run(List.of(echo("第二次")));
        check(first, "第一次运行调用了两个工具", 2, "第一次甲");
        check(second, "同一个 AgentRunner 接着运行第二次，只调用了一个工具", 1, "第二次");
        Grade.equal("第二次运行之后，第一次返回的记录不应当变多", 2, first.size());

        // 两次运行同时进行，每调用一个工具都互相等到对方，记录是交错写进去的
        Map<String, List<String>> lines = new ConcurrentHashMap<>();
        List<Thread> threads = new ArrayList<>();
        for (String who : List.of("甲", "乙")) {
            List<ToolCall> calls =
                    List.of(new ToolCall("grade_gate", who + "一"), new ToolCall("grade_gate", who + "二"));
            threads.add(Thread.ofPlatform().daemon().start(() -> lines.put(who, runQuietly(runner, calls))));
        }
        for (Thread thread : threads) thread.join(5000);
        for (String who : List.of("甲", "乙")) {
            List<String> own = lines.getOrDefault(who, List.of("没有返回"));
            Grade.check(
                    own.size() == 2 && own.get(0).contains(who + "一") && own.get(1).contains(who + "二"),
                    "同一个 AgentRunner 同时执行甲、乙两次运行，各调用两个工具。" + who + "拿到的记录里应当只有自己的",
                    "两行，依次有“" + who + "一”“" + who + "二”",
                    own);
        }
        Grade.check(
                !context.getBean(GateTool.class).missed,
                "同一个 AgentRunner 同时执行甲、乙两次运行，一次还没有结束时，另一次一直没有开始调用工具。"
                        + "每次运行用自己的 RunLog 就不会混，不用加锁让它们排队",
                "两次运行一起往下执行",
                "一次等 3 秒，也没有等到另一次");
    }

    private static List<String> runQuietly(AgentRunner runner, List<ToolCall> calls) {
        try {
            return List.copyOf(runner.run(calls));
        } catch (RuntimeException e) {
            return List.of("抛出了 " + e);
        }
    }

    private static void check(List<String> lines, String note, int size, String text) {
        Grade.check(
                lines != null && lines.size() == size && lines.get(0).contains(text),
                note + "，返回的记录不对",
                size + " 行，第一行里有“" + text + "”",
                lines);
    }

    @Test
    @DisplayName("启动时读出笔记文件，关闭时先记下调用次数再写回文件")
    void lifecycle(@TempDir Path dir) throws Exception {
        Path file = dir.resolve("notes.txt");
        Files.writeString(file, "旧笔记 预算\n");
        try (var second = SpringApplication.run(App.class, "--notes.file=" + file)) {
            NoteStore store = bean(second, NoteStore.class);
            Grade.equal("文件里已经有一条笔记，启动之后应当能搜到", List.of("旧笔记 预算"), store.search("预算"));
            bean(second, AgentRunner.class)
                    .run(List.of(new ToolCall("save_note", "新笔记 三万"), new ToolCall("search_notes", "三万")));
            Grade.equal("运行中用 save_note 存了一条，应当能搜到", List.of("新笔记 三万"), store.search("三万"));
        }
        List<String> lines = Files.readAllLines(file);
        Grade.check(
                lines.size() >= 2 && lines.subList(0, 2).equals(List.of("旧笔记 预算", "新笔记 三万")),
                "关闭之后，原有的和新存的笔记都应当写回文件",
                "前两行是“旧笔记 预算”“新笔记 三万”",
                lines);
        Grade.check(
                lines.size() == 3 && lines.get(2).contains("2 次"),
                "这次调用了 2 次工具，关闭时应当先由 UsageCounter 记成一条笔记，再由 NoteStore 写文件",
                "第三行写着调用了 2 次",
                lines);
    }

    @Test
    @DisplayName("标了 @Audited 的方法每次被调用都留下审计记录：工具名、是否成功、耗时，异常原样抛出")
    void auditsAnnotatedMethods() {
        AuditLog audit = bean(context, AuditLog.class);
        GradeService service = context.getBean(GradeService.class);

        for (int wait : List.of(60, 240)) {
            int before = audit.entries().size();
            long begin = System.nanoTime();
            String result = service.slow(new ToolCall("grade_slow", "" + wait));
            long whole = (System.nanoTime() - begin) / 1_000_000;
            List<AuditLog.Entry> added = added(audit, before);
            Grade.check(
                    added.size() == 1 && added.get(0).tool().equals("grade_slow") && added.get(0).ok(),
                    "判题往容器里放了一个 Bean，它有标了 @Audited 的方法。用 ToolCall[tool=grade_slow] 成功调用一次，审计记录不对",
                    "一条，工具名 grade_slow，成功",
                    added);
            // 上限是调用方量到的时间：机器再慢，方法自己用的也不会比它长
            long millis = added.get(0).millis();
            Grade.check(
                    millis >= wait - 10 && millis <= whole + 20,
                    "方法里等了 " + wait + " 毫秒，记下的耗时不对",
                    wait + " 毫秒左右",
                    millis + " 毫秒");
            Grade.equal("加了审计之后，方法的返回值应当照样交给调用方", "做完了", result);
        }

        int beforeFailure = audit.entries().size();
        IllegalStateException thrown =
                Grade.throwsException(
                        IllegalStateException.class,
                        "标了 @Audited 的方法抛出 IllegalStateException，调用方应当收到同一个异常",
                        () -> service.broken(new ToolCall("grade_broken", "x")));
        Grade.equal("调用方收到的异常说明变了", "CRM 返回 500", thrown.getMessage());
        List<AuditLog.Entry> failed = added(audit, beforeFailure);
        Grade.check(
                failed.size() == 1 && failed.get(0).tool().equals("grade_broken") && !failed.get(0).ok(),
                "方法抛出异常时，也应当留下审计记录",
                "一条，工具名 grade_broken，失败",
                failed);

        int beforePlain = audit.entries().size();
        service.plain(new ToolCall("grade_plain", "x"));
        Grade.equal("没有标 @Audited 的方法不应当留下记录，多出来的记录不对", List.of(), added(audit, beforePlain));
    }

    @Test
    @DisplayName("一次运行里连续调用几个工具，每一次都有审计记录")
    void auditsEveryCallInRun() {
        AgentRunner runner = bean(context, AgentRunner.class);
        AuditLog audit = bean(context, AuditLog.class);
        int before = audit.entries().size();
        runner.run(List.of(echo("一"), new ToolCall("search_notes", "二"), echo("三")));
        // 几个工具可以同时调用，记录的先后不一定，只看每个工具有几条
        Grade.equal(
                "一次运行调用了 grade_echo 两次、search_notes 一次，留下的审计记录不对（按工具名排序）",
                List.of("grade_echo", "grade_echo", "search_notes"),
                added(audit, before).stream().map(AuditLog.Entry::tool).sorted().toList());
    }

    private static List<AuditLog.Entry> added(AuditLog audit, int before) {
        List<AuditLog.Entry> entries = audit.entries();
        return entries.subList(before, entries.size());
    }

    private static ToolCall echo(String input) {
        return new ToolCall("grade_echo", input);
    }

    /** 取 Bean；没有登记时用中文说明，不把 Spring 的英文异常直接给学习者看。 */
    private static <T> T bean(ApplicationContext context, Class<T> type) {
        T bean;
        try {
            bean = context.getBean(type);
        } catch (NoSuchBeanDefinitionException e) {
            String name = type.getSimpleName();
            throw Grade.failure(
                    "容器里没有 " + name + " 这个 Bean", "启动时由容器创建 " + name, "没有找到，看看 " + name + " 类上有没有 @Component");
        }
        return bean;
    }
}
