package com.mll.judge;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.ToolProvider;
import mll.lessonkit.Grade;

/** 编译学习者写的测试，拿它去跑正确的实现和一份份改错的实现。 */
final class Mutants {
    private static final String PACKAGE = "com/mll/approvals/";
    private static final Duration LIMIT = Duration.ofSeconds(15);
    /** 进程启动要多久看电脑忙不忙，不算进上面的限时。 */
    private static final Duration START_LIMIT = Duration.ofSeconds(25);

    private static final Path JUDGE = Path.of(System.getenv("MLL_JUDGE_TESTS"));
    private static final Path TARGET = Path.of(System.getenv("LESSON_TARGET"));
    /** 实现一律用起始代码里的那份，学习者改动过也不影响判题。 */
    private static final Path ORIGINAL = JUDGE.resolve("../starter/src/main").normalize();

    private static final Path WORK = tempDirectory();
    private static final List<Path> JARS = jars();
    private static final Map<String, Outcome> CORRECT = new HashMap<>();

    private static Path compiled;
    private static AssertionError notCompiled;
    private static Process runner;
    private static BufferedReader answers;
    /** 正在运行的那条测试，还没有开始时是 null。 */
    private static volatile String running;
    private static volatile boolean outOfMemory;
    private static URI postgres;
    private static int number;

    private Mutants() {}

    record Outcome(int count, List<String> failures) {
        boolean passed() {
            return count > 0 && failures.isEmpty();
        }
    }

    /** 把 file 里的 find 换成 replace，bug 用一句话说错在哪里。 */
    record Mutant(String bug, String file, String find, String replace) {}

    /** 学习者的 type 在正确的实现上全过。每个测试类只跑一次，记住结果。 */
    static void passesOnCorrect(String type) {
        compile();
        Outcome outcome = CORRECT.computeIfAbsent(type, key -> run(key, compiled));
        requireTests(type, outcome);
        if (!outcome.passed()) {
            throw Grade.failure("实现是对的，" + type + " 里却有不通过的测试", "全部通过", list(outcome));
        }
    }

    /** 换一种写法的正确实现，测试也应当全过。 */
    static void passesOnVariant(String type, String file) throws IOException {
        String source = Files.readString(JUDGE.resolve("variants").resolve(file));
        Outcome outcome = run(type, compileOne(file, source), compiled);
        if (!outcome.passed()) {
            throw Grade.failure(
                    "规则没变，只是换了一种写法，" + type + " 就不通过了。测试看结果，不要看它调用了仓储的哪些方法、调用了几次。"
                            + "用 mock 准备的仓储不会记住写进去的状态，要再查一次的写法就查不到，查数据用会存数据的假仓储",
                    "全部通过",
                    list(outcome));
        }
    }

    /** 每一份改错的实现，type 里都要有测试不通过。 */
    static void catches(String type, Mutant... mutants) throws IOException {
        passesOnCorrect(type);
        List<String> missed = new ArrayList<>();
        for (Mutant mutant : mutants) {
            String source = Files.readString(ORIGINAL.resolve("java/" + PACKAGE + mutant.file()));
            if (!source.contains(mutant.find())) {
                throw new IllegalStateException(mutant.file() + " 里没有找到要改的地方：" + mutant.find());
            }
            Path changed = compileOne(mutant.file(), source.replace(mutant.find(), mutant.replace()));
            Outcome outcome = run(type, changed, compiled);
            // 改的地方都不影响启动，启动不了是判题自己的问题，不能算学习者发现了错误
            if (outcome.failures().stream().anyMatch(line -> line.startsWith(MutantRunner.NOT_STARTED))) {
                throw new IllegalStateException(mutant.bug() + "：" + list(outcome));
            }
            if (outcome.passed()) missed.add(mutant.bug());
        }
        if (missed.isEmpty()) return;
        throw Grade.failure(
                "把实现改错，" + type + " 没有发现",
                "每一种错误都至少有一条测试不通过",
                "改成下面这样，" + CORRECT.get(type).count() + " 条测试还是全部通过：\n" + String.join("\n", missed));
    }

    private static void requireTests(String type, Outcome outcome) {
        if (outcome.count() == -1) {
            throw Grade.failure("没有找到测试类 " + type, "src/test/java/" + PACKAGE + type + ".java", "没有这个类");
        }
        if (outcome.count() == 0 && outcome.failures().isEmpty()) {
            throw Grade.failure(type + " 里还没有测试", "至少有一个 @Test 或 @ParameterizedTest 方法", "0 条测试");
        }
    }

    private static String list(Outcome outcome) {
        return String.join("\n", outcome.failures().stream().limit(4).toList());
    }

    // ---------- 编译 ----------

    private static void compile() {
        if (notCompiled != null) throw notCompiled;
        if (compiled != null) return;
        // 目录和练习里的一样，报错的路径才对得上
        Path project = WORK.resolve("project");
        Path tests = project.resolve("src/test/java");
        Path classes = WORK.resolve("classes");
        try {
            copy(ORIGINAL.resolve("java"), project.resolve("src/main/java"));
            copy(TARGET.resolve("src/test/java"), tests);
            // 换成连判题的数据库
            Files.copy(
                    JUDGE.resolve("variants/TempPostgres.java"),
                    tests.resolve(PACKAGE + "TempPostgres.java"),
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            copy(ORIGINAL.resolve("resources"), classes);
            copy(TARGET.resolve("src/test/resources"), classes);
            List<Path> files;
            try (Stream<Path> found = Files.walk(project)) {
                files = found.filter(file -> file.toString().endsWith(".java")).toList();
            }
            String errors = javac(files, classes, JARS);
            if (!errors.isEmpty()) {
                notCompiled = Grade.buildFailed("你写的测试编译没通过", project, "", errors);
                throw notCompiled;
            }
            compiled = classes;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Path compileOne(String file, String source) throws IOException {
        Path root = WORK.resolve("mutant-" + ++number);
        Path java = root.resolve("sources").resolve(PACKAGE + file);
        Files.createDirectories(java.getParent());
        Files.writeString(java, source);
        List<Path> classpath = new ArrayList<>(JARS);
        classpath.add(compiled);
        String errors = javac(List.of(java), root.resolve("classes"), classpath);
        if (!errors.isEmpty()) throw new IllegalStateException("改错的实现编译没通过：" + errors);
        return root.resolve("classes");
    }

    private static String javac(List<Path> files, Path output, List<Path> classpath) throws IOException {
        Files.createDirectories(output);
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        var problems = new DiagnosticCollector<JavaFileObject>();
        try (var manager = compiler.getStandardFileManager(problems, Locale.ROOT, StandardCharsets.UTF_8)) {
            var options = List.of("-parameters", "-proc:none", "-d", output.toString(), "-cp", join(classpath));
            compiler.getTask(null, manager, problems, options, null, manager.getJavaFileObjectsFromPaths(files))
                    .call();
        }
        return String.join(
                "\n",
                problems.getDiagnostics().stream()
                        .filter(problem -> problem.getKind() == Diagnostic.Kind.ERROR)
                        .map(Mutants::describe)
                        .toList());
    }

    /** 写成 Maven 的样子，判题工具认得出位置，会配上中文说明。 */
    private static String describe(Diagnostic<? extends JavaFileObject> problem) {
        String file = problem.getSource() == null ? "" : problem.getSource().getName();
        return "[ERROR] " + file + ":[" + problem.getLineNumber() + "," + problem.getColumnNumber() + "] "
                + problem.getMessage(Locale.ROOT).replace("\n", "\n[ERROR]");
    }

    // ---------- 运行 ----------

    private static Outcome run(String type, Path... directories) {
        try {
            if (runner == null) startRunner();
            String job = String.join(
                    "\t",
                    join(List.of(directories)),
                    PACKAGE.replace('/', '.') + type,
                    type.contains("Flow") ? newDatabase() : "");
            running = null;
            runner.getOutputStream().write((job + "\n").getBytes(StandardCharsets.UTF_8));
            runner.getOutputStream().flush();
            String answer = CompletableFuture.supplyAsync(Mutants::nextAnswer)
                    .get(LIMIT.toMillis(), TimeUnit.MILLISECONDS);
            if (answer == null) {
                runner = null;
                String test = running == null ? "" : "运行「" + running + "」时，";
                return new Outcome(1, List.of(test + (outOfMemory
                        ? "内存用完了，判题时堆上限是 256 MB。看看有没有停不下来的循环，一直在往集合里加东西"
                        : "测试进程自己退出了，检查有没有调用 System.exit")));
            }
            String[] parts = answer.split(MutantRunner.SEPARATOR);
            return new Outcome(Integer.parseInt(parts[0]), Arrays.asList(parts).subList(1, parts.length));
        } catch (TimeoutException e) {
            runner.destroyForcibly();
            runner = null;
            String at = running == null ? "停在启动应用的时候" : "停在「" + running + "」";
            return new Outcome(1, List.of(at + "，" + LIMIT.toSeconds()
                    + " 秒还没有跑完。看看有没有等不到的闩锁，或者在要用几个线程的测试上加了 @Transactional"));
        } catch (InterruptedException | ExecutionException | IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String nextAnswer() {
        try {
            for (String line = answers.readLine(); line != null; line = answers.readLine()) {
                if (line.startsWith("@@")) return line.substring(2);
                if (line.startsWith(MutantRunner.RUNNING)) running = line.substring(MutantRunner.RUNNING.length());
                if (line.startsWith("Terminating due to java.lang.OutOfMemoryError")) outOfMemory = true;
            }
            return null;
        } catch (IOException e) {
            return null;
        }
    }

    private static void startRunner() throws IOException {
        List<Path> classpath = new ArrayList<>(JARS);
        classpath.add(Path.of("target/test-classes").toAbsolutePath());
        Path mockito = JARS.stream()
                .filter(jar -> jar.getFileName().toString().startsWith("mockito-core"))
                .findFirst()
                .orElseThrow();
        // 命令行太长在 Windows 上起不来，写进参数文件
        Path arguments = WORK.resolve("java-arguments");
        Files.write(
                arguments,
                Stream.of(
                                "-Xmx256m",
                                "-XX:MaxMetaspaceSize=256m",
                                "-XX:+ExitOnOutOfMemoryError",
                                "-javaagent:" + mockito,
                                "-Xshare:off",
                                "-XX:TieredStopAtLevel=1",
                                "-XX:+UseSerialGC",
                                "-Dfile.encoding=UTF-8",
                                "-Dstdout.encoding=UTF-8",
                                // 启动过的应用不关，关一次要一秒多；最后连同进程一起结束
                                "-Dspring.test.context.cache.maxSize=32",
                                // 测试里没写监听地址时也只听本机：听全部地址，
                                // 别的程序占着 127.0.0.1 的同一个端口，请求会被它接走
                                "-Dserver.address=127.0.0.1",
                                "-Dspring.datasource.hikari.minimum-idle=0",
                                "-cp",
                                join(classpath),
                                MutantRunner.class.getName())
                        .map(argument -> '"' + argument.replace("\\", "\\\\") + '"')
                        .toList());
        Path java = Path.of(System.getProperty("java.home"), "bin", "java");
        runner = new ProcessBuilder(java.toString(), "@" + arguments)
                .directory(WORK.toFile())
                .redirectError(WORK.resolve("runner.log").toFile())
                .start();
        answers = new BufferedReader(new InputStreamReader(runner.getInputStream(), StandardCharsets.UTF_8));
        Process started = runner;
        Runtime.getRuntime().addShutdownHook(new Thread(started::destroyForcibly));
        outOfMemory = false;
        try {
            CompletableFuture.supplyAsync(Mutants::nextAnswer).get(START_LIMIT.toSeconds(), TimeUnit.SECONDS);
        } catch (InterruptedException | ExecutionException | TimeoutException e) {
            started.destroyForcibly();
            runner = null;
            throw new IllegalStateException("运行测试的进程 25 秒还没有启动，电脑太忙，等一会儿再判一次", e);
        }
    }

    /** 每次运行给一个新的数据库，前一份错误实现留下的数据不影响后一份。 */
    private static String newDatabase() throws IOException {
        if (postgres == null) postgres = startPostgres();
        String name = "judge_" + ++number;
        String[] user = postgres.getUserInfo().split(":", 2);
        String server = "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getPort();
        try (var connection = DriverManager.getConnection(server + postgres.getPath(), user[0], user[1]);
                var statement = connection.createStatement()) {
            statement.execute("create database " + name);
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
        return server + "/" + name + "?user=" + user[0] + "&password=" + user[1];
    }

    private static URI startPostgres() throws IOException {
        Path repository = JUDGE.resolve("../../../..").normalize();
        Process process = new ProcessBuilder(
                        "node", repository.resolve("packages/lesson-kit/src/services/cli.ts").toString(), "postgres")
                .redirectError(ProcessBuilder.Redirect.INHERIT)
                .start();
        String url = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))
                .readLine();
        if (url == null) throw new IllegalStateException("临时的 PostgreSQL 没有起来");
        // 握着它的标准输入：判题进程结束，管道断开，它自己收尾
        KEEP.add(process);
        return URI.create(url);
    }

    private static final List<Process> KEEP = new ArrayList<>();

    // ---------- 文件 ----------

    private static List<Path> jars() {
        String classpath =
                System.getProperty("surefire.test.class.path", System.getProperty("java.class.path"));
        return Arrays.stream(classpath.split(File.pathSeparator))
                .filter(entry -> entry.endsWith(".jar"))
                .map(Path::of)
                .toList();
    }

    private static String join(List<Path> paths) {
        return String.join(File.pathSeparator, paths.stream().map(Path::toString).toList());
    }

    private static void copy(Path from, Path to) throws IOException {
        if (!Files.isDirectory(from)) return;
        List<Path> files;
        try (Stream<Path> found = Files.walk(from)) {
            files = found.filter(Files::isRegularFile).toList();
        }
        for (Path file : files) {
            Path target = to.resolve(from.relativize(file).toString());
            Files.createDirectories(target.getParent());
            Files.copy(file, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static Path tempDirectory() {
        try {
            Path directory = Files.createTempDirectory("mll-mutants-").toRealPath();
            Runtime.getRuntime().addShutdownHook(new Thread(() -> {
                try (Stream<Path> paths = Files.walk(directory)) {
                    for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) {
                        Files.deleteIfExists(path);
                    }
                } catch (IOException e) {
                    PrintStream error = System.err;
                    error.println("临时目录没有删干净：" + directory);
                }
            }));
            return directory;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
