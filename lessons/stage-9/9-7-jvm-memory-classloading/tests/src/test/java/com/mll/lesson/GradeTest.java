package com.mll.lesson;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import javax.tools.ToolProvider;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class GradeTest {
    private static final String ECHO = "grade.plugins.Echo";
    private static final String UNITS = "com.mll.text.Units";

    @TempDir static Path root;
    static Path first;
    static Path second;
    static Path withTool;
    static Path broken;

    /** 判题自己的插件：按输入回答自己是哪一版、看到了什么。 */
    private static final String ECHO_SOURCE =
            """
            package grade.plugins;

            public class Echo implements com.mll.lesson.Tool {
                private static int served = 0;

                public String run(String input) {
                    served++;
                    if (input.equals("版本")) return "VERSION";
                    if (input.equals("次数")) return "" + served;
                    if (input.equals("单位")) return com.mll.text.Units.degrees(1);
                    if (input.equals("加载器")) {
                        ClassLoader seen = Thread.currentThread().getContextClassLoader();
                        return seen == getClass().getClassLoader() ? "插件自己的" : "" + seen;
                    }
                    if (input.equals("登记")) {
                        System.getProperties().put("grade.loader",
                                new java.lang.ref.WeakReference<>(getClass().getClassLoader()));
                        return "ok";
                    }
                    if (input.equals("出错")) throw new IllegalStateException("插件里出错了");
                    if (input.startsWith("短")) return input;
                    return input + "x".repeat(20_000);
                }
            }
            """;

    @BeforeAll
    static void compilePlugins() throws IOException {
        first = gradeCompile("first", "Echo", ECHO_SOURCE.replace("VERSION", "v1"));
        second =
                gradeCompile(
                        "second",
                        "Echo",
                        ECHO_SOURCE.replace("VERSION", "v2"),
                        "Units",
                        """
                        package com.mll.text;

                        public class Units {
                            public static String degrees(int value) {
                                return value + "，插件自带的 Units";
                            }
                        }
                        """);
        withTool =
                gradeCompile(
                        "with-tool",
                        "Echo",
                        ECHO_SOURCE.replace("VERSION", "v3"),
                        "Tool",
                        "package com.mll.lesson; public interface Tool { String run(String input); }");
        broken =
                gradeCompile(
                        "broken",
                        "Echo",
                        """
                        package grade.plugins;

                        public class Echo implements com.mll.lesson.Tool {
                            public Echo() {
                                throw new IllegalStateException("连不上天气服务");
                            }

                            public String run(String input) {
                                return input;
                            }
                        }
                        """);
    }

    static Path gradeCompile(String name, String... namesAndSources) throws IOException {
        Path sources = Files.createDirectories(root.resolve(name + "-src"));
        Path output = Files.createDirectories(root.resolve(name));
        List<String> args =
                new ArrayList<>(
                        List.of(
                                "-proc:none",
                                "-encoding",
                                "UTF-8",
                                "-cp",
                                gradeLocation(Tool.class),
                                "-d",
                                output.toString()));
        for (int i = 0; i < namesAndSources.length; i += 2) {
            Path file = sources.resolve(namesAndSources[i] + ".java");
            Files.writeString(file, namesAndSources[i + 1]);
            args.add(file.toString());
        }
        int code =
                ToolProvider.getSystemJavaCompiler()
                        .run(null, null, null, args.toArray(String[]::new));
        if (code != 0) throw new IOException("判题用的插件编译失败，检查 Tool 接口有没有改动");
        return output;
    }

    static String gradeLocation(Class<?> type) {
        try {
            return Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI())
                    .toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static PluginClassLoader gradeLoader(Path dir) {
        return new PluginClassLoader("判题", dir, GradeTest.class.getClassLoader());
    }

    static Class<?> gradeLoad(PluginClassLoader loader, String name) {
        Class<?> type =
                Grade.doesNotThrow("从插件目录加载 " + name + " 时抛出了异常", () -> loader.loadClass(name));
        Grade.check(type != null, "loadClass 返回了 null", name + " 的 Class 对象", "null");
        return type;
    }

    static ToolRegistry gradeInstall(String name, Path dir) {
        ToolRegistry registry = new ToolRegistry();
        Grade.doesNotThrow("install 抛出了异常", () -> registry.install(name, dir, ECHO));
        return registry;
    }

    @Test
    @DisplayName("插件目录里的类能加载出来并运行，程序的类路径上没有它")
    void loadsFromDirectory() throws Exception {
        PluginClassLoader loader = gradeLoader(first);
        Class<?> type = gradeLoad(loader, ECHO);
        Grade.check(
                type.getClassLoader() == loader,
                "加载出来的类不是由这个 PluginClassLoader 定义的",
                loader,
                type.getClassLoader());
        Tool tool = (Tool) type.getDeclaredConstructor().newInstance();
        Grade.equal("加载出来的工具运行结果不对", "v1", tool.run("版本"));
    }

    @Test
    @DisplayName("目录里没有的类抛出 ClassNotFoundException，说明里写着类名")
    void missingClass() {
        String name = "grade.plugins.Nope";
        ClassNotFoundException error =
                Grade.throwsException(
                        ClassNotFoundException.class,
                        "插件目录和程序里都没有 " + name,
                        () -> gradeLoader(first).loadClass(name));
        Grade.check(
                String.valueOf(error.getMessage()).contains(name),
                "抛出的异常没有说是哪个类找不到",
                "说明里有 " + name,
                error.getMessage());
    }

    @Test
    @DisplayName("两个目录里的同名类各加载一份，同一个加载器多次加载得到同一个类")
    void isolatesSameName() {
        PluginClassLoader one = gradeLoader(first);
        PluginClassLoader two = gradeLoader(second);
        Class<?> a = gradeLoad(one, ECHO);
        Class<?> b = gradeLoad(two, ECHO);
        Grade.check(a != b, "两个目录里的同名类变成了同一个", "两个不同的 Class", "同一个 Class");
        Grade.check(gradeLoad(one, ECHO) == a, "同一个加载器第二次加载，得到了另一个类", a, "另一个 Class");
        ToolRegistry registry = gradeInstall("旧版", first);
        Grade.doesNotThrow("再装一个同名类的工具时出错", () -> registry.install("新版", second, ECHO));
        registry.call("旧版", "你好");
        registry.call("旧版", "你好");
        Grade.equal("新版的静态计数被旧版的调用影响了", "1", registry.call("新版", "次数"));
        Grade.equal("旧版和新版没有各用各的代码", "v1", registry.call("旧版", "版本"));
        Grade.equal("旧版和新版没有各用各的代码", "v2", registry.call("新版", "版本"));
    }

    @Test
    @DisplayName("插件和程序里有同名的类时，插件用自己目录里的那份")
    void ownCopyFirst() {
        PluginClassLoader loader = gradeLoader(second);
        Grade.check(
                gradeLoad(loader, UNITS).getClassLoader() == loader,
                "插件目录里有 " + UNITS + "，加载到的却是程序里的那份",
                "由插件的加载器定义",
                "由 " + gradeLoad(loader, UNITS).getClassLoader() + " 定义");
        Grade.equal(
                "插件运行时用到的 Units 不是自己带的那份",
                "1，插件自带的 Units",
                gradeInstall("单位", second).call("单位", "单位"));
        Grade.check(
                gradeLoad(gradeLoader(first), UNITS) == com.mll.text.Units.class,
                "插件没有自带 Units 时，应当用程序里的那份",
                com.mll.text.Units.class.getClassLoader(),
                gradeLoad(gradeLoader(first), UNITS).getClassLoader());
    }

    @Test
    @DisplayName("Tool 接口始终用程序的那份，插件目录里混进了 Tool 也能安装")
    void sharesToolInterface() {
        ToolRegistry registry = gradeInstall("混进接口", withTool);
        Grade.equal("装好的工具运行结果不对", "v3", registry.call("混进接口", "版本"));
        Grade.check(
                gradeLoad(gradeLoader(withTool), Tool.class.getName()) == Tool.class,
                "插件的加载器给出了另一个 Tool",
                "和程序里是同一个 Tool",
                "插件目录里的那份");
    }

    @Test
    @DisplayName("call 期间线程上下文类加载器是插件的，正常返回和抛异常之后都还原")
    void contextClassLoader() {
        ToolRegistry registry = gradeInstall("上下文", first);
        Thread thread = Thread.currentThread();
        ClassLoader before = thread.getContextClassLoader();
        ClassLoader marker = new ClassLoader("调用方", GradeTest.class.getClassLoader()) {};
        thread.setContextClassLoader(marker);
        try {
            Grade.equal("插件运行时看到的线程上下文类加载器不对", "插件自己的", registry.call("上下文", "加载器"));
            gradeRestored(marker, "插件正常返回之后，线程上下文类加载器没有还原");
            Grade.throwsException(
                    IllegalStateException.class,
                    "插件抛出的异常应当原样传给调用方",
                    () -> registry.call("上下文", "出错"));
            gradeRestored(marker, "插件抛出异常之后，线程上下文类加载器没有还原");
        } finally {
            thread.setContextClassLoader(before);
        }
    }

    static void gradeRestored(ClassLoader expected, String note) {
        ClassLoader actual = Thread.currentThread().getContextClassLoader();
        Grade.check(
                actual == expected,
                note,
                "调用之前的那个",
                actual instanceof PluginClassLoader ? "还是插件的加载器" : actual);
    }

    @Test
    @DisplayName("换新版本、卸载之后，旧的类加载器都能被回收，新版本的次数从 0 数起")
    void releasesLoader() throws Exception {
        ToolRegistry registry = gradeInstall("天气", first);
        registry.call("天气", "登记");
        registry.call("天气", "你好");
        Grade.equal("调用了两次，callsOf 的结果不对", 2, registry.callsOf("天气"));
        WeakReference<?> replaced = gradeRegistered();
        registry.install("天气", second, ECHO);
        gradeCollected(replaced, "换成新版本之后，旧版本的类加载器还被什么东西引用着");
        registry.call("天气", "登记");
        Grade.equal("新版本只调用了一次，callsOf 的结果不对", 1, registry.callsOf("天气"));
        WeakReference<?> removed = gradeRegistered();
        registry.uninstall("天气");
        gradeCollected(removed, "卸载之后，类加载器还被什么东西引用着");
        Grade.throwsException(
                IllegalArgumentException.class,
                "工具已经卸载，再调用应当报没有安装",
                () -> registry.call("天气", "你好"));
    }

    @Test
    @DisplayName("新版本装不上时，旧版本还能继续调用，次数接着数")
    void keepsOldWhenInstallFails() {
        ToolRegistry registry = gradeInstall("天气", first);
        registry.call("天气", "你好");
        Grade.throwsException(
                ReflectiveOperationException.class,
                "新版本的目录里没有要装的类，install 应当抛出异常",
                () -> registry.install("天气", second, "grade.plugins.Nope"));
        Grade.equal(
                "新版本没有装上，旧版本却不能用了",
                "v1",
                Grade.doesNotThrow(
                        "新版本没有装上，再调用旧版本时抛出了异常。先把新工具创建好，再卸掉旧的",
                        () -> registry.call("天气", "版本")));
        Grade.equal("新版本没有装上，旧版本的次数不对", 2, registry.callsOf("天气"));
        Grade.throwsException(
                Exception.class,
                "新版本的类能加载，构造方法却抛出了异常，install 也应当抛出异常",
                () -> registry.install("天气", broken, ECHO));
        Grade.equal(
                "新版本的构造方法抛出了异常，旧版本却不能用了",
                "v1",
                Grade.doesNotThrow(
                        "新版本的构造方法抛出了异常，再调用旧版本时也抛出了异常。先把新工具创建好，再卸掉旧的",
                        () -> registry.call("天气", "版本")));
        Grade.equal("新版本的构造方法抛出了异常，旧版本的次数不对", 3, registry.callsOf("天气"));
    }

    static WeakReference<?> gradeRegistered() {
        return (WeakReference<?>) System.getProperties().remove("grade.loader");
    }

    static void gradeCollected(WeakReference<?> loader, String note) throws Exception {
        Grade.eventually(
                Duration.ofSeconds(4),
                note,
                "垃圾回收之后，这个类加载器不在了",
                () -> {
                    System.gc();
                    return loader.get() == null ? "已回收" : "还在内存里";
                },
                "已回收"::equals);
    }

    @Test
    @DisplayName("调用几千次之后，堆里只留最近 100 条输出，recentOutputs 按先后给出它们")
    void keepsRecentOutputs() {
        ToolRegistry registry = gradeInstall("天气", first);
        long before = gradeHeapUsed();
        for (int i = 0; i < 3000; i++) registry.call("天气", "第" + i + "次");
        long grown = (gradeHeapUsed() - before) / 1024 / 1024;
        List<String> recent = registry.recentOutputs();
        Grade.equal("调用了 3000 次，recentOutputs 的条数不对", 100, recent.size());
        for (int i = 0; i < 100; i++) {
            String text = recent.get(i);
            String expected = "第" + (2900 + i) + "次";
            Grade.equal(
                    "recentOutputs 第 " + (i + 1) + " 条不对，应当旧的在前",
                    expected,
                    text.substring(0, Math.min(text.length(), expected.length())));
            Grade.check(
                    text.equals(expected + "x".repeat(20_000)),
                    "recentOutputs 第 " + (i + 1) + " 条的内容不完整，应当原样保存工具的输出",
                    expected.length() + 20_000 + " 个字符",
                    text.length() + " 个字符");
        }
        Grade.check(
                grown < 12,
                "调用 3000 次、每次输出约 40 KB，垃圾回收之后堆的占用涨了很多",
                "100 条约 4 MB，不超过 12 MB",
                "涨了 " + grown + " MB");
        gradeNothingPilesUp(registry);
    }

    /** 每条都很短，留下来也不显眼，靠次数才看得出有没有一直在攒。 */
    static void gradeNothingPilesUp(ToolRegistry registry) {
        for (int i = 0; i < 100; i++) registry.call("天气", "短" + i);
        long before = gradeHeapUsed();
        for (int i = 0; i < 300_000; i++) registry.call("天气", "短" + i);
        long grown = (gradeHeapUsed() - before) / 1024 / 1024;
        // 量完之后还要用到 registry，否则它会先被整个回收，什么也量不出来
        Grade.equal(
                "又调用了 30 万次，recentOutputs 的最后一条不对",
                "短299999",
                registry.recentOutputs().getLast());
        Grade.check(
                grown < 6,
                "又调用了 30 万次，每次只输出几个字，垃圾回收之后占用没有回落，说明每次调用都留下了东西",
                "涨幅接近 0，不超过 6 MB",
                "涨了 " + grown + " MB");
    }

    static long gradeHeapUsed() {
        System.gc();
        System.gc();
        return ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed();
    }

    @Test
    @DisplayName("在 64 MB 堆、24 MB 元空间的进程里，反复换版本和调用 5000 轮不会内存溢出")
    void survivesSmallHeap() throws Exception {
        String separator = System.getProperty("path.separator");
        Path log = root.resolve("load.txt");
        Process process =
                new ProcessBuilder(
                                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                                "-Xmx64m",
                                "-XX:MaxMetaspaceSize=24m",
                                "-XX:MaxDirectMemorySize=16m",
                                "-XX:ActiveProcessorCount=4",
                                "-Dstdout.encoding=UTF-8",
                                "-cp",
                                gradeLocation(Tool.class) + separator + gradeLocation(Load.class),
                                Load.class.getName(),
                                first.toString(),
                                second.toString())
                        .redirectErrorStream(true)
                        .redirectOutput(log.toFile())
                        .start();
        boolean finished = process.waitFor(20, TimeUnit.SECONDS);
        process.destroyForcibly();
        String output = Files.readString(log, StandardCharsets.UTF_8).strip();
        Grade.check(
                finished,
                "5000 轮没有在 20 秒内跑完，内存快用完时，大部分时间都花在垃圾回收上",
                "跑完 5000 轮",
                output.isEmpty() ? "没有任何输出" : output);
        Grade.equal("进程没有跑完 5000 轮", "跑完 5000 轮", output.lines().findFirst().orElse("没有任何输出"));
    }

    /** 在另一个进程里运行，堆和元空间都很小。 */
    static class Load {
        public static void main(String[] args) {
            int round = 0;
            String result = "跑完 5000 轮";
            try {
                ToolRegistry registry = new ToolRegistry();
                for (round = 1; round <= 5000; round++) {
                    registry.install("天气", Path.of(args[round % 2]), ECHO);
                    registry.call("天气", "第" + round + "次");
                }
            } catch (Throwable error) {
                result = "第 " + round + " 轮抛出 " + error;
            }
            System.out.println(result);
            System.out.flush();
            Runtime.getRuntime().halt(0);
        }
    }
}
