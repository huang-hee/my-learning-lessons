package com.mll.lesson;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.jar.JarFile;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/** 离线构建学习者的 notes/，再看构建出来的东西：类路径、依赖树、jar 能不能运行。 */
class GradeTest {
    private static final String DEPENDENCY_PLUGIN = "org.apache.maven.plugins:maven-dependency-plugin:3.8.1";
    private static final String APP = "com/mll/notes/cli/App.class";
    private static final String EXPORTER = "com/mll/notes/HtmlExporter.class";
    private static final String HELP_PLUGIN = "org.apache.maven.plugins:maven-help-plugin:3.6.0";
    /** 判题自己要用的，学习者没有写过；都列在 tests/pom.xml 里，缺了由判题适配器联网取。 */
    private static final List<String> JUDGE_TOOLS =
            List.of(DEPENDENCY_PLUGIN, HELP_PLUGIN, "org.apache.commons:commons-lang3:3.11");
    /** 日志里每次插件调用的那一行，如「--- resources:3.3.1:resources (default-resources) @ notes-core ---」。 */
    private static final Pattern PLUGIN_RUN = Pattern.compile("--- (?:maven-)?(\\w+)(?:-plugin)?:\\S+ \\((\\S+)\\) @");
    /** 合并后的 POM 里来自 Maven 默认配置的版本，注释写着它从哪里来。 */
    private static final Pattern DEFAULT_VERSION = Pattern.compile(
            "<artifactId>maven-(\\w+)-plugin</artifactId>[^\\n]*\\n\\s*<version>([^<]+)</version>\\s*<!-- [^\\n]*default-lifecycle-bindings");

    private record Output(int code, String text) {}

    /** 一个模块：目录、运行时类路径、依赖树。 */
    private record Module(Path dir, List<String> classpath, String tree) {
        List<String> jars() {
            return classpath.stream().map(entry -> Path.of(entry).getFileName().toString()).toList();
        }

        String version(String artifact) {
            Pattern name = Pattern.compile(Pattern.quote(artifact) + "-(\\d[^/]*)\\.jar");
            return jars().stream().map(name::matcher).filter(Matcher::matches).map(m -> m.group(1)).findFirst().orElse("没有");
        }
    }

    private static Path project;
    private static Output build;

    @BeforeAll
    static void buildProject() throws Exception {
        project = Path.of(System.getenv("MLL_JUDGE_STAGE"), "notes");
        build = maven(
                project,
                "package",
                DEPENDENCY_PLUGIN + ":build-classpath",
                DEPENDENCY_PLUGIN + ":tree",
                "-DincludeScope=runtime",
                "-Dmdep.outputFile=target/mll-classpath.txt",
                "-DoutputFile=target/mll-tree.txt");
    }

    // ---- 第 1 步 ----

    @Test
    @DisplayName("export 和 prompt 都能运行：运行时的 commons-lang3 满足 commons-text 的要求")
    void appRuns() throws Exception {
        Module app = appModule();
        List<String> command = List.of(
                "-cp", app.dir().resolve("target/classes") + File.pathSeparator + String.join(File.pathSeparator, app.classpath()),
                "com.mll.notes.cli.App");
        Output failed = tryBoth(command);
        if (failed == null) return;
        if (failed.text().contains("NoSuchMethodError") || failed.text().contains("NoClassDefFoundError: org/apache/commons/lang3")) {
            throw Grade.failure(
                    "能编译，运行 export 却找不到方法：commons-text 是按新版 commons-lang3 编译的，类路径上放的是旧版",
                    "commons-lang3 3.14.0（commons-text 1.12.0 声明的版本）或更新",
                    "commons-lang3 " + app.version("commons-lang3") + "\n" + firstLines(failed.text(), 2));
        }
        throw Grade.failure("用构建出来的类和运行时依赖启动 App，结果不对", "输出转义过的 HTML 和拼好的提示词", failed.text());
    }

    @Test
    @DisplayName("JUnit 只在测试时可用，不在运行时的类路径里")
    void junitIsTestOnly() throws Exception {
        List<Module> modules = modules();
        List<String> scopes = modules.stream()
                .flatMap(module -> module.tree().lines())
                .filter(line -> line.contains("org.junit.jupiter:junit-jupiter"))
                .map(line -> line.replaceFirst("^[ +\\\\|-]*", ""))
                .distinct()
                .toList();
        Matcher wrong = Pattern.compile("scope' for org\\.junit\\S+ must be one of \\[(.+?)] but is '(.+?)'").matcher(build.text());
        if (wrong.find()) {
            throw Grade.failure("JUnit 的 <scope> 写错了，没有 " + wrong.group(2) + " 这个范围，Maven 会当成默认的 compile", "test", wrong.group(2));
        }
        Grade.check(!scopes.isEmpty(), "依赖里没有 JUnit 了，测试编译不过", "junit-jupiter 的范围是 test", "没有声明 JUnit");
        for (Module module : modules) {
            List<String> leaked = module.jars().stream().filter(jar -> jar.matches("(?:junit|opentest4j|apiguardian).*")).toList();
            Grade.check(leaked.isEmpty(), "JUnit 会跟着程序一起发布", "junit-jupiter 的范围是 test", String.join("\n", leaked));
        }
        List<String> others = scopes.stream().filter(line -> !line.matches(".*:test(?: .*)?")).toList();
        Grade.check(
                others.isEmpty(),
                "JUnit 不会发布出去，但正式代码里也能用它，误用了编译器不会提醒",
                "junit-jupiter 的范围是 test，只有测试代码看得到",
                String.join("\n", others));
    }

    // ---- 第 2 步 ----

    @Test
    @DisplayName("打包得到的 jar 复制到别的目录，用 java -jar 就能运行")
    void jarRunsAnywhere() throws Exception {
        Path target = appModule().dir().resolve("target");
        List<String> problems = new ArrayList<>();
        for (Path jar : jars(target)) {
            Output failed = runCopy(jar);
            if (failed == null) return;
            problems.add(jar.getFileName() + "：" + firstLines(failed.text(), 1).replaceFirst(", in \\S+$", ""));
        }
        String all = String.join("\n", problems);
        String note = "没有哪个 jar 能单独运行";
        if (all.contains("no main manifest attribute")) note = "jar 的清单里没有写主类，java -jar 不知道从哪里开始";
        if (all.contains("NoClassDefFoundError")) note = "jar 能启动，但依赖没有放进去，换个目录就找不到类了";
        if (all.contains("NoSuchMethodError")) note = "jar 里装进去的 commons-lang3 是旧版";
        Matcher main = Pattern.compile("Could not find or load main class (\\S+)").matcher(all);
        if (main.find()) note = "清单里写的主类 " + main.group(1) + " 不存在，要写完整的类名，包括包名";
        throw Grade.failure(note, "java -jar 能运行 export 和 prompt", problems.isEmpty() ? relative(target) + " 里没有 jar" : all);
    }

    @Test
    @DisplayName("打包用到的插件都写明了版本，换一台机器构建结果也一样")
    void pluginVersionsArePinned() throws Exception {
        Path target = appModule().dir().resolve("target");
        boolean packaged = false;
        for (Path jar : jars(target)) packaged |= runCopy(jar) == null;
        List<String> missing = BuildErrors.pluginsWithoutVersion(build.text());
        Grade.check(
                missing.isEmpty(),
                "有插件没写版本，Maven 会自己挑一个，什么时候变了都不知道",
                "每个插件都有 <version>",
                String.join("\n", missing));
        List<String> defaults = defaultVersions();
        Grade.check(
                defaults.isEmpty(),
                "构建时用到了没有写版本的插件，版本由本机的 Maven 决定，换一台机器就可能变",
                "resources、compiler、surefire、jar 也在 pom.xml 里写明版本",
                String.join("\n", defaults));
        Grade.check(packaged, "还没有能运行的 jar，先完成上一条", "打出能运行的 jar", "没有");
    }

    // ---- 第 3 步 ----

    @Test
    @DisplayName("在 notes 目录构建一次，得到 notes-core 和 notes-cli 两个模块的 jar，各装各的类")
    void twoModules() throws Exception {
        builds();
        for (String name : List.of("notes-core", "notes-cli")) {
            Path target = project.resolve(name).resolve("target");
            Grade.check(!jars(target).isEmpty(), "没有构建出 " + name + "，父工程的 modules 里写了它吗", relative(target) + " 里有 jar", "没有");
        }
        Path classes = project.resolve("notes-cli/target/classes");
        // 看 notes-cli 自己编译出的类，不看它的 jar：shade 会把 notes-core 的类合进去，那是对的
        List<String> compiled = classFiles(classes);
        List<String> copied;
        // 可以另外打出测试 jar、源码 jar，要看的是装着 HtmlExporter 的那个
        Path core = null;
        for (Path path : jars(project.resolve("notes-core/target"))) {
            try (JarFile jar = new JarFile(path.toFile())) {
                if (jar.getEntry(EXPORTER) != null) core = path;
            }
        }
        Grade.check(core != null, "notes-core 的 jar 里没有 HtmlExporter", EXPORTER, "没有");
        try (JarFile jar = new JarFile(core.toFile())) {
            Grade.check(jar.getEntry(APP) == null, "命令行的 App 应当在 notes-cli 里", "notes-core 里没有 App", APP);
            copied = compiled.stream().filter(name -> jar.getEntry(name) != null).toList();
        }
        Grade.check(compiled.contains(APP), "notes-cli 里没有 App", relative(classes.resolve(APP)), "没有");
        Grade.check(
                copied.isEmpty(),
                "notes-core 里的类在 notes-cli 里又放了一份，应当通过依赖使用 notes-core 的那份",
                "notes-cli 的源码里只有命令行的类",
                String.join("\n", copied.stream().map(name -> relative(classes.resolve(name))).toList()));
    }

    @Test
    @DisplayName("notes-core 只带自己用到的依赖，没有 Velocity；notes-cli 依赖 notes-core")
    void dependenciesAreSplit() throws Exception {
        Module core = module("notes-core");
        Grade.check(
                core.jars().stream().anyMatch(jar -> jar.startsWith("commons-text-")),
                "notes-core 要用 commons-text 转义 HTML",
                "运行时依赖里有 commons-text",
                core.jars());
        List<String> extra = core.jars().stream().filter(jar -> jar.matches("(?:velocity|slf4j|notes-cli).*")).toList();
        Grade.check(extra.isEmpty(), "只有命令行用到的依赖，也压给了每个使用 notes-core 的工程", "没有 Velocity、slf4j", extra);
        Module cli = module("notes-cli");
        Grade.check(
                cli.jars().stream().anyMatch(jar -> jar.startsWith("notes-core-")) || cli.classpath().stream().anyMatch(entry -> entry.contains("notes-core")),
                "notes-cli 没有依赖 notes-core",
                "运行时依赖里有 notes-core",
                cli.jars());
    }

    @Test
    @DisplayName("commons-lang3 的版本由父工程的 dependencyManagement 统一管理：改这一处，两个模块一起变")
    void versionIsManagedOnce() throws Exception {
        module("notes-core");
        module("notes-cli");
        Path copy = Files.createTempDirectory("mll-maven-");
        try {
            copyTree(project, copy);
            setManagedVersion(copy.resolve("pom.xml"), "commons-lang3", "3.11");
            Output changed = maven(
                    copy,
                    "compile",
                    DEPENDENCY_PLUGIN + ":build-classpath",
                    DEPENDENCY_PLUGIN + ":tree",
                    "-DincludeScope=runtime",
                    "-Dmdep.outputFile=target/mll-classpath.txt",
                    "-DoutputFile=target/mll-tree.txt");
            if (changed.code() != 0) throw BuildErrors.explain(copy, changed.text(), JUDGE_TOOLS);
            for (String name : List.of("notes-core", "notes-cli")) {
                String version = read(copy, copy.resolve(name)).version("commons-lang3");
                Grade.check(
                        version.equals("3.11"),
                        "把父工程里 commons-lang3 的版本改成 3.11，" + name + " 没有跟着变，它自己又写了一遍版本",
                        name + " 用的也是 3.11",
                        version);
            }
        } finally {
            delete(copy);
        }
    }

    // ---- 构建 ----

    private static Output maven(Path dir, String... arguments) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(System.getProperty("os.name").startsWith("Windows") ? "mvn.cmd" : "mvn");
        command.addAll(List.of("-o", "-B", "-ntp", "-Dstyle.color=never"));
        String repo = System.getenv("MLL_MAVEN_REPO");
        if (repo != null && !repo.isBlank()) command.add("-Dmaven.repo.local=" + Path.of(repo.strip()).toAbsolutePath());
        command.addAll(List.of(arguments));
        return run(dir, Duration.ofSeconds(50), command);
    }

    private static Output run(Path dir, Duration limit, List<String> command) throws Exception {
        Path log = Files.createTempFile("mll-output-", ".log");
        try {
            Process process = new ProcessBuilder(command)
                    .directory(dir.toFile())
                    .redirectErrorStream(true)
                    .redirectOutput(log.toFile())
                    .start();
            try {
                if (!process.waitFor(limit.toMillis(), TimeUnit.MILLISECONDS)) {
                    return new Output(-1, limit.toSeconds() + " 秒内没有结束\n" + Files.readString(log));
                }
                return new Output(process.exitValue(), Files.readString(log, StandardCharsets.UTF_8));
            } finally {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly().waitFor();
            }
        } finally {
            Files.deleteIfExists(log);
        }
    }

    /** 构建没成功时，后面的要求都没法检查，说明原因。 */
    private static void builds() throws IOException {
        if (build.code() != 0) throw BuildErrors.explain(project, build.text(), JUDGE_TOOLS);
    }

    /** 构建时用到、版本却来自 Maven 默认配置的插件：换一个 Maven，它们的版本就变了。 */
    private static List<String> defaultVersions() throws Exception {
        Path file = project.resolve("target/mll-effective.xml");
        Output output = maven(project, HELP_PLUGIN + ":effective-pom", "-Dverbose", "-Doutput=" + file);
        if (output.code() != 0) throw BuildErrors.explain(project, output.text(), JUDGE_TOOLS);
        Set<String> used = new HashSet<>();
        PLUGIN_RUN.matcher(build.text()).results().filter(run -> !run.group(2).equals("default-cli")).forEach(run -> used.add(run.group(1)));
        return DEFAULT_VERSION.matcher(Files.readString(file)).results()
                .filter(match -> used.contains(match.group(1)))
                .map(match -> "maven-" + match.group(1) + "-plugin 没有写版本，这台机器上用的是 " + match.group(2))
                .distinct()
                .toList();
    }

    // ---- 构建出来的东西 ----

    private static List<Module> modules() throws IOException {
        builds();
        List<Module> found = new ArrayList<>();
        try (Stream<Path> files = Files.walk(project)) {
            for (Path file : files.filter(path -> path.endsWith("target/mll-tree.txt")).sorted().toList()) {
                found.add(read(project, file.getParent().getParent()));
            }
        }
        return found;
    }

    private static Module module(String name) throws IOException {
        builds();
        Grade.check(
                Files.exists(project.resolve(name).resolve("target/mll-tree.txt")),
                "没有构建出 " + name + " 模块",
                "notes/pom.xml 的 modules 里有 " + name,
                "没有");
        return read(project, project.resolve(name));
    }

    private static Module read(Path root, Path dir) throws IOException {
        Path classpath = dir.resolve("target/mll-classpath.txt");
        String text = Files.exists(classpath) ? Files.readString(classpath).strip() : "";
        List<String> entries = text.isEmpty() ? List.of() : Arrays.asList(text.split(Pattern.quote(File.pathSeparator)));
        return new Module(dir, entries, Files.readString(dir.resolve("target/mll-tree.txt")));
    }

    private static Module appModule() throws IOException {
        return modules().stream()
                .filter(module -> Files.exists(module.dir().resolve("target/classes").resolve(APP)))
                .findFirst()
                .orElseThrow(() -> Grade.failure("构建出来的类里没有 com.mll.notes.cli.App", APP, "没有"));
    }

    /** 能发布的 jar；original- 开头的是 shade 插件留下的原件。 */
    private static List<Path> jars(Path target) throws IOException {
        if (!Files.isDirectory(target)) return List.of();
        try (Stream<Path> files = Files.list(target)) {
            return files.filter(path -> path.toString().endsWith(".jar"))
                    .filter(path -> !path.getFileName().toString().startsWith("original-"))
                    .sorted()
                    .toList();
        }
    }

    /** 目录里编译出来的类，写成 jar 里的路径。内部类跟着外面的类走，不单独列。 */
    private static List<String> classFiles(Path classes) throws IOException {
        if (!Files.isDirectory(classes)) return List.of();
        try (Stream<Path> files = Files.walk(classes)) {
            return files.map(file -> classes.relativize(file).toString().replace('\\', '/'))
                    .filter(name -> name.endsWith(".class") && !name.contains("$") && !name.endsWith("-info.class"))
                    .sorted()
                    .toList();
        }
    }

    // ---- 运行 App：内容每次随机，写死输出没有用 ----

    private static Output runCopy(Path jar) throws Exception {
        Path dir = Files.createTempDirectory("mll-jar-");
        try {
            Path copy = Files.copy(jar, dir.resolve("app.jar"));
            return tryBoth(List.of("-jar", copy.toString()));
        } finally {
            delete(dir);
        }
    }

    /** 两个子命令都正确时返回 null，否则返回出错的那次。 */
    private static Output tryBoth(List<String> launcher) throws Exception {
        int amount = ThreadLocalRandom.current().nextInt(100, 1000);
        Path dir = Files.createTempDirectory("mll-notes-");
        try {
            Path notes = dir.resolve("notes.txt");
            Files.writeString(notes, "住宿 & 餐补|金额 <= " + amount + " 元\n审批|先提交\n");
            Map<List<String>, String> runs = new TreeMap<>(Comparator.comparing(List::toString));
            runs.put(
                    List.of("export", notes.toString()),
                    "<ul>\n  <li><b>住宿 &amp; 餐补</b> 金额 &lt;= " + amount + " 元</li>\n  <li><b>审批</b> 先提交</li>\n</ul>");
            runs.put(
                    List.of("prompt", notes.toString(), "limit " + amount),
                    "根据下面的笔记回答问题。\n- 住宿 & 餐补：金额 <= " + amount + " 元\n- 审批：先提交\n问题：limit " + amount);
            for (Map.Entry<List<String>, String> each : runs.entrySet()) {
                List<String> command = new ArrayList<>(List.of(
                        Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                        "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8", "-XX:TieredStopAtLevel=1"));
                command.addAll(launcher);
                command.addAll(each.getKey());
                Output output = run(dir, Duration.ofSeconds(15), command);
                String text = output.text().replace("\r\n", "\n").strip();
                if (output.code() != 0 || !text.equals(each.getValue())) return new Output(output.code(), text);
            }
            return null;
        } finally {
            delete(dir);
        }
    }

    // ---- pom.xml ----

    /** 把 dependencyManagement 里某个依赖的版本改掉，相当于有人升级了一次版本。 */
    private static void setManagedVersion(Path pom, String artifact, String version) throws Exception {
        Document document = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(pom.toFile());
        boolean changed = false;
        for (Element management : children(document.getDocumentElement(), "dependencyManagement")) {
            for (Element dependencies : children(management, "dependencies")) {
                for (Element dependency : children(dependencies, "dependency")) {
                    if (!artifact.equals(text(dependency, "artifactId"))) continue;
                    for (Element element : children(dependency, "version")) {
                        element.setTextContent(version);
                        changed = true;
                    }
                }
            }
        }
        Grade.check(changed, "父工程没有管理 " + artifact + " 的版本", "notes/pom.xml 的 dependencyManagement 里有 " + artifact, "没有");
        TransformerFactory.newInstance().newTransformer().transform(new DOMSource(document), new StreamResult(pom.toFile()));
    }

    private static List<Element> children(Element parent, String name) {
        List<Element> found = new ArrayList<>();
        NodeList nodes = parent.getChildNodes();
        for (int i = 0; i < nodes.getLength(); i++) {
            Node node = nodes.item(i);
            if (node instanceof Element element && element.getTagName().equals(name)) found.add(element);
        }
        return found;
    }

    private static String text(Element parent, String name) {
        return children(parent, name).stream().map(element -> element.getTextContent().strip()).findFirst().orElse("");
    }

    // ---- 文件 ----

    private static String relative(Path path) {
        return "notes/" + project.relativize(path).toString().replace('\\', '/');
    }

    private static String firstLines(String text, int count) {
        return String.join("\n", text.lines().filter(line -> !line.isBlank()).limit(count).toList());
    }

    private static void copyTree(Path from, Path to) throws IOException {
        try (Stream<Path> paths = Files.walk(from)) {
            for (Path path : paths.toList()) {
                Path part = from.relativize(path);
                if (Stream.iterate(part, p -> p != null, Path::getParent).anyMatch(p -> p.endsWith("target"))) continue;
                Path destination = to.resolve(part.toString());
                if (Files.isDirectory(path)) Files.createDirectories(destination);
                else Files.copy(path, destination);
            }
        }
    }

    private static void delete(Path root) throws IOException {
        try (Stream<Path> paths = Files.walk(root)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }
}
