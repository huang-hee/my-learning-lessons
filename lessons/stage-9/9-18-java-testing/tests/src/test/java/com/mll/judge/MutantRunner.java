package com.mll.judge;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.launcher.TestExecutionListener;
import org.junit.platform.launcher.TestIdentifier;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;

/**
 * 在单独的进程里运行学习者的测试类。每次用一个新的类加载器，前面那次换上的实现不会留下来；
 * Spring、Mockito 这些库只加载一次，所以换几份错误的实现也不慢。
 *
 * <p>标准输入每行一个任务：类文件目录、测试类、数据库地址，用制表符隔开。结果写成以 @@ 开头的一行，
 * 启动好了也写一行；每条测试开始时写一行 @&gt; 加它的名字。
 */
public final class MutantRunner {
    static final String NOT_STARTED = "应用没有启动起来：";
    static final String SEPARATOR = "\u0001";
    /** 后面接正在运行的测试的名字。 */
    static final String RUNNING = "@>";

    private MutantRunner() {}

    public static void main(String[] args) throws Exception {
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        var output = new PrintStream(System.out, true, StandardCharsets.UTF_8);
        output.println("@@");
        for (String line = input.readLine(); line != null; line = input.readLine()) {
            String[] job = line.split("\t", -1);
            System.setProperty("judge.jdbc.url", job[2]);
            output.println("\n@@" + run(job[0], job[1], output));
        }
        System.exit(0);
    }

    private static String run(String directories, String testClass, PrintStream output) throws Exception {
        List<URL> urls = new ArrayList<>();
        for (String directory : directories.split(File.pathSeparator)) {
            urls.add(new File(directory).toURI().toURL());
        }
        var loader = new URLClassLoader(urls.toArray(URL[]::new), MutantRunner.class.getClassLoader());
        Thread.currentThread().setContextClassLoader(loader);
        forgetApplicationClass();
        Class<?> type;
        try {
            type = Class.forName(testClass, false, loader);
        } catch (ClassNotFoundException e) {
            return "-1";
        }
        var listener = new Listener(output);
        LauncherFactory.create()
                .execute(
                        LauncherDiscoveryRequestBuilder.request()
                                .selectors(DiscoverySelectors.selectClass(type))
                                .build(),
                        listener);
        return listener.count + SEPARATOR + String.join(SEPARATOR, listener.failures);
    }

    /** Spring Boot 按包名记住了上次找到的应用类，那是上一个类加载器里的，用它启动会报找不到类。 */
    private static void forgetApplicationClass() throws ReflectiveOperationException {
        var field = Class.forName("org.springframework.boot.test.context.AnnotatedClassFinder")
                .getDeclaredField("cache");
        field.setAccessible(true);
        ((Map<?, ?>) field.get(null)).clear();
    }

    private static final class Listener implements TestExecutionListener {
        private final List<String> failures = new ArrayList<>();
        private final PrintStream output;
        private int count;

        private Listener(PrintStream output) {
            this.output = output;
        }

        @Override
        public void executionStarted(TestIdentifier test) {
            if (test.isTest()) output.println("\n" + RUNNING + test.getDisplayName());
        }

        @Override
        public void executionFinished(TestIdentifier test, TestExecutionResult result) {
            if (test.isTest()) count++;
            if (result.getStatus() == TestExecutionResult.Status.SUCCESSFUL) return;
            Throwable error = result.getThrowable().orElseThrow();
            String message = String.valueOf(error.getMessage());
            // 第一条已经写了启动不了的原因，后面的只是说「不再试了」
            if (message.startsWith("ApplicationContext failure threshold")) return;
            boolean start = message.startsWith("Failed to load ApplicationContext");
            failures.add(start ? NOT_STARTED + firstLines(error) : test.getDisplayName() + "：" + firstLines(error));
        }
    }

    private static String firstLines(Throwable error) {
        Throwable root = error;
        while (root.getCause() != null && root.getCause() != root) root = root.getCause();
        String text = root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
        return text.lines()
                .map(String::strip)
                .filter(line -> !line.isEmpty())
                .limit(4)
                .reduce((a, b) -> a + " " + b)
                .map(line -> line.length() > 300 ? line.substring(0, 300) + "…" : line)
                .orElse(root.getClass().getSimpleName());
    }
}
