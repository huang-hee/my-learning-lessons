package mll.lessonkit;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * 用在「让学习者写测试」的课：把练习目录复制一份，换上指定的实现，运行学习者写的测试。
 *
 * <p>files 是「练习目录里的路径 → 判题目录 tests/ 里的路径」，不需要替换时传 {@code Map.of()}。
 * 每次都要另起一次 Maven，约 2 秒，这种课在 lesson.json 里用 --case-timeout 放宽单条限时。
 */
public final class LearnerTests {
    private LearnerTests() {}

    private record Outcome(boolean passed, String output) {}

    /** 在正确的实现上，学习者写的测试应当全部通过。 */
    public static void pass(Duration limit, Map<String, String> files) throws Exception {
        Outcome outcome = run(limit, files);
        if (!outcome.passed()) {
            throw Grade.failure("实现是对的，但你写的测试没有通过", "测试在正确的实现上全部通过", outcome.output());
        }
    }

    /** 换上一份有错的实现，学习者写的测试应当至少有一条不通过。bug 说明错在哪里，如「下标从 1 开始数」。 */
    public static void catchBug(Duration limit, String bug, Map<String, String> files) throws Exception {
        if (run(limit, files).passed()) {
            throw Grade.failure("换上一份有错的实现，你写的测试没有发现：" + bug, "至少有一条测试不通过", "测试全部通过");
        }
    }

    private static Outcome run(Duration limit, Map<String, String> files) throws Exception {
        Path target = Path.of(System.getenv("LESSON_TARGET"));
        Path judge = Path.of(System.getenv("MLL_JUDGE_TESTS"));
        Path dir = Files.createTempDirectory("mll-learner-tests-");
        try {
            copy(target, dir);
            for (Map.Entry<String, String> file : files.entrySet()) {
                Path to = dir.resolve(file.getKey());
                Files.createDirectories(to.getParent());
                Files.write(to, Files.readAllBytes(judge.resolve(file.getValue())));
            }
            List<String> command = new ArrayList<>();
            boolean windows = System.getProperty("os.name").startsWith("Windows");
            command.addAll(List.of(windows ? "mvn.cmd" : "mvn", "-o", "-q", "-B", "-Dstyle.color=never"));
            String repo = System.getenv("MLL_MAVEN_REPO");
            if (repo != null && !repo.isBlank()) command.add("-Dmaven.repo.local=" + Path.of(repo.strip()).toAbsolutePath());
            String limits = System.getenv("MLL_TEST_JVM");
            if (limits != null) {
                // pom.xml 里写了 argLine 时，命令行的不起作用
                command.add("-DargLine=" + limits);
                Path pom = dir.resolve("pom.xml");
                Files.writeString(pom, Files.readString(pom).replaceAll("<argLine>(?=\\s*[^\\s<])", "<argLine>" + limits + " "));
            }
            command.add("test");
            Path log = dir.resolve("mll-output.log");
            Process process =
                    new ProcessBuilder(command)
                            .directory(dir.toFile())
                            .redirectErrorStream(true)
                            .redirectOutput(log.toFile())
                            .start();
            boolean finished = process.waitFor(limit.toMillis(), TimeUnit.MILLISECONDS);
            if (!finished) {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly().waitFor();
            }
            String output = Files.readString(log, StandardCharsets.UTF_8);
            String errors = errors(output);
            if (!finished) {
                throw Grade.failure("你写的测试没有在限时内跑完", Grade.seconds(limit) + "内跑完", errors);
            }
            if (output.contains("COMPILATION ERROR")) {
                throw Grade.buildFailed("你写的测试编译没通过", dir, "", output);
            }
            if (countTests(dir.resolve("target/surefire-reports")) == 0) {
                throw Grade.failure(
                        "练习目录里没有运行到测试",
                        "src/test/java 里有名字以 Test 结尾的类，类里有 @Test 方法",
                        errors.isEmpty() ? "一条测试也没有" : errors);
            }
            if (process.exitValue() == 0) return new Outcome(true, "");
            String failures = failures(dir.resolve("target/surefire-reports"));
            return new Outcome(false, failures.isEmpty() ? errors : failures);
        } finally {
            delete(dir);
        }
    }

    private static final Pattern TESTS = Pattern.compile("<testsuite[^>]* tests=\"(\\d+)\"");

    private static int countTests(Path reports) throws IOException {
        if (!Files.isDirectory(reports)) return 0;
        int count = 0;
        try (Stream<Path> files = Files.list(reports)) {
            for (Path file : files.filter(path -> path.toString().endsWith(".xml")).toList()) {
                Matcher matcher = TESTS.matcher(Files.readString(file, StandardCharsets.UTF_8));
                if (matcher.find()) count += Integer.parseInt(matcher.group(1));
            }
        }
        return count;
    }

    /** 完整写出原因的测试最多几条，其余只列名字 */
    private static final int MAX_FAILURES = 5;
    /** 每条测试最多写几行 */
    private static final int MAX_LINES = 8;

    private record Failure(String test, String file, int line, String message) {
        String describe() {
            List<String> lines = new ArrayList<>(message.lines().filter(line -> !line.isBlank()).toList());
            int hidden = lines.size() - MAX_LINES;
            if (hidden > 0) {
                lines = new ArrayList<>(lines.subList(0, MAX_LINES));
                lines.add("……还有 " + hidden + " 行");
            }
            String where = line == 0 ? "" : file + " 第 " + line + " 行：";
            return test + " 没有通过：\n  " + where + String.join("\n  ", lines);
        }
    }

    /** 从 Surefire 的报告里逐条写出没有通过的测试；没有报告时返回空字符串。 */
    private static String failures(Path reports) throws Exception {
        List<Failure> found = new ArrayList<>();
        try (Stream<Path> files = Files.list(reports)) {
            for (Path file : files.filter(path -> path.toString().endsWith(".xml")).sorted().toList()) {
                NodeList cases =
                        DocumentBuilderFactory.newInstance()
                                .newDocumentBuilder()
                                .parse(file.toFile())
                                .getElementsByTagName("testcase");
                for (int index = 0; index < cases.getLength(); index++) {
                    Element test = (Element) cases.item(index);
                    Element failure = child(test, "failure");
                    Element error = child(test, "error");
                    if (failure != null || error != null) found.add(failure(test, failure, error));
                }
            }
        }
        // JUnit 的执行顺序和书写顺序无关，按文件里的先后写
        found.sort(Comparator.comparing(Failure::file).thenComparing(Failure::line));
        List<String> lines = new ArrayList<>();
        found.stream().limit(MAX_FAILURES).forEach(item -> lines.add(item.describe()));
        List<String> rest = found.stream().skip(MAX_FAILURES).map(Failure::test).toList();
        if (!rest.isEmpty()) lines.add("还有 " + rest.size() + " 条没有通过：" + String.join("、", rest));
        return String.join("\n", lines);
    }

    private static Element child(Element parent, String name) {
        return (Element) parent.getElementsByTagName(name).item(0);
    }

    private static Failure failure(Element test, Element failure, Element error) {
        String className = test.getAttribute("classname");
        String simpleName = className.substring(className.lastIndexOf('.') + 1);
        Element problem = failure != null ? failure : error;
        String type = problem.getAttribute("type");
        String message = problem.getAttribute("message").strip();
        if (failure == null || message.isEmpty()) {
            // 断言失败只看内容；抛出异常时要写出是哪种异常
            type = type.substring(type.lastIndexOf('.') + 1);
            message = message.isEmpty() ? type : type + ": " + message;
        }
        // 调用栈从里到外，第一处测试类自己的代码就是出错的位置
        Matcher at =
                Pattern.compile("at (?:\\S+/)?" + Pattern.quote(className) + "[.$]\\S*\\((\\S+?):(\\d+)\\)")
                        .matcher(problem.getTextContent());
        boolean located = at.find();
        return new Failure(
                simpleName + "." + test.getAttribute("name"),
                located ? at.group(1) : simpleName,
                located ? Integer.parseInt(at.group(2)) : 0,
                message);
    }

    private static String errors(String output) {
        List<String> lines =
                output.lines()
                        // 前面是出错的位置和原因，后面是 Maven 自己的说明
                        .takeWhile(line -> !line.contains("Failed to execute goal"))
                        .filter(line -> line.startsWith("[ERROR]"))
                        .map(line -> line.substring("[ERROR]".length()).strip())
                        .filter(line -> !line.isEmpty())
                        .filter(line -> !line.startsWith("Tests run:") && !line.startsWith("COMPILATION ERROR"))
                        .map(line -> line.replaceFirst("^.*[/\\\\]mll-learner-tests-\\d+[/\\\\]", ""))
                        .distinct()
                        .limit(8)
                        .toList();
        return String.join("\n", lines);
    }

    private static void copy(Path from, Path to) throws IOException {
        Files.walkFileTree(
                from,
                new SimpleFileVisitor<>() {
                    @Override
                    public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) throws IOException {
                        String name = dir.getFileName().toString();
                        if (!dir.equals(from) && (name.equals("target") || name.equals(".git"))) {
                            return FileVisitResult.SKIP_SUBTREE;
                        }
                        Files.createDirectories(to.resolve(from.relativize(dir).toString()));
                        return FileVisitResult.CONTINUE;
                    }

                    @Override
                    public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                        if (attrs.isRegularFile()) Files.copy(file, to.resolve(from.relativize(file).toString()));
                        return FileVisitResult.CONTINUE;
                    }
                });
    }

    private static void delete(Path root) throws IOException {
        try (Stream<Path> paths = Files.walk(root)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }
}
