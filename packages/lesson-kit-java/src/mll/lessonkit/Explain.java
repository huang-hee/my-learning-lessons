package mll.lessonkit;

import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.opentest4j.AssertionFailedError;
import org.opentest4j.MultipleFailuresError;

/** 把用例里抛出的异常写成三段式说明。 */
final class Explain {
    private Explain() {}

    /** 练习源码：「包名对应的路径/文件名」→ 相对练习目录的路径 */
    private static final Map<String, String> SOURCES = findSources();

    private static final String DISPLAY = System.getenv().getOrDefault("MLL_JUDGE_DISPLAY", "");

    private static final Pattern EXPECTED_BUT_WAS =
            Pattern.compile(
                    "^(.*?)(?: ==>)?[ :]*expected:? ?<(.*)> but was:? ?<(.*)>\\s*$", Pattern.DOTALL);

    private static final String[][] KNOWN = {
        {"java.lang.NullPointerException", "用到了 null：对应的值还没有赋值，或者方法返回了 null"},
        {"java.lang.ArrayIndexOutOfBoundsException", "数组下标越界"},
        {"java.lang.StringIndexOutOfBoundsException", "字符串下标越界"},
        {"java.lang.IndexOutOfBoundsException", "下标越界"},
        {"java.lang.ClassCastException", "强制类型转换失败：对象实际不是这个类型"},
        {"java.lang.NumberFormatException", "字符串不是合法的数字"},
        {"java.lang.ArithmeticException", "算术错误，多半是整数除以 0"},
        {"java.lang.UnsupportedOperationException", "这个对象不支持这个操作：List.of、Map.of、toList() 得到的集合不能修改"},
        {"java.util.ConcurrentModificationException", "遍历集合的同时修改了它"},
        {"java.util.NoSuchElementException", "取了不存在的元素：Optional 是空的，或集合已经取完"},
        {"java.lang.StackOverflowError", "递归太深，调用栈溢出：检查递归有没有停下来的条件"},
        {"java.lang.IllegalMonitorStateException", "没有持有锁就调用了 wait、notify 或 unlock"},
        {"java.util.concurrent.RejectedExecutionException", "线程池拒绝了任务：已经关闭，或队列满了"},
        {"java.lang.InterruptedException", "线程在等待时被中断了"},
    };

    record Result(String message, String expected, String actual) {}

    static Result of(Throwable thrown) {
        if (thrown instanceof MultipleFailuresError multiple && multiple.hasFailures()) {
            return of(multiple.getFailures().get(0));
        }
        if (thrown instanceof GradeFailure failure) {
            return new Result(failure.note(), failure.expected(), failure.actual());
        }
        if (thrown instanceof AssertionError) return assertion((AssertionError) thrown);

        OutOfMemoryError exhausted = Memory.in(thrown);
        if (exhausted != null) return Memory.explain(exhausted);

        if (portTaken(thrown)) return of(Grade.environment("要用的端口被别的程序占着；端口写死在代码里时，改回从配置或环境变量读"));

        Result startup = Spring.startupFailure(thrown);
        if (startup != null) return startup;

        Result bean = Spring.beanFailure(thrown);
        if (bean != null) return bean;

        Result broken = classInit(thrown);
        if (broken != null) return broken;

        Throwable cause = unwrap(thrown);
        if (cause instanceof AssertionError) return of(cause);
        Result transaction = transaction(thrown);
        if (transaction != null) return transaction;
        String at = locate(cause.getStackTrace());
        String note = cause instanceof NullPointerException ? NullPointer.describe(cause) : known(cause);
        if (cause instanceof StackOverflowError) {
            Recursion recursion = recursion(cause.getStackTrace());
            if (recursion != null) {
                return new Result(
                        "代码运行时抛出了异常：" + recursion.note(), "正常运行结束，不抛出异常", recursion.at() + "：StackOverflowError");
            }
        }
        Result timeout = at == null ? timeout(thrown, null, null) : null;
        if (timeout != null) return timeout;
        if (at == null && !(cause instanceof StackOverflowError)) {
            if (innermost(chain(cause)) != null || !fromJudge(cause)) return calledCode(cause);
            return new Result(
                    "判题代码在使用你的返回值时出错了：常见原因是方法返回了 null、返回的集合里少了要有的那一项，"
                            + "或返回值的类型、结构和要求不一致"
                            + (note == null ? "" : "（" + note + "）"),
                    "返回值和要求一致",
                    rawSummary(cause));
        }
        return new Result(
                "代码运行时抛出了异常" + (note == null ? "" : "：" + note),
                "正常运行结束，不抛出异常",
                (at == null ? "" : at + "：") + rawSummary(cause));
    }

    /** 判题自己启动的服务、测试框架启动的应用监听不了端口。调用栈里有练习代码时，可能是练习监听了两次，不算。 */
    private static boolean portTaken(Throwable thrown) {
        List<Throwable> chain = chain(thrown);
        return innermost(chain) == null
                && chain.stream()
                        .anyMatch(
                                item ->
                                        item.getClass().getSimpleName().equals("PortInUseException")
                                                || item instanceof java.net.BindException
                                                        && String.valueOf(item.getMessage()).contains("in use"));
    }

    private static final Pattern TIMEOUT = Pattern.compile("Timeout(?:Exception|Error)$");

    /**
     * 判题等练习的代码等到了超时，如 HttpTimeoutException、TimeoutException。调用栈里有练习代码时不归这里说明，返回 null。
     *
     * @param what 在等什么，接在「没有等到」后面；null 表示判题没有写明
     */
    static Result timeout(Throwable thrown, String what, java.time.Duration waited) {
        List<Throwable> chain = chain(thrown);
        if (innermost(chain) != null) return null;
        for (Throwable item : chain) {
            if (!TIMEOUT.matcher(item.getClass().getSimpleName()).find()) continue;
            return new Result(
                    "判题" + (waited == null ? "等到超时也" : "等了 " + Grade.seconds(waited)) + "没有等到"
                            + (what == null ? "你的代码给出结果：代码可能卡住了，或者要等全部做完才返回" : what),
                    "在限时内等到",
                    "一直没有等到（" + rawSummary(item) + "）");
        }
        return null;
    }

    /** 异常是在被调用的代码里抛出的，但最外层看不到练习代码：框架换过一层，或者练习里只写了接口和配置。 */
    private static Result calledCode(Throwable thrown) {
        List<Throwable> chain = chain(thrown);
        String at = innermost(chain);
        Throwable root = chain.get(chain.size() - 1);
        String note = known(root);
        return new Result(
                "调用时抛出了异常" + (note == null ? "" : "：" + note),
                "正常运行结束，不抛出异常",
                (at == null ? "" : at + "：") + rawSummary(root));
    }

    private static final Pattern NO_TRANSACTION =
            Pattern.compile(
                    "No EntityManager with actual transaction available"
                            + "|No existing transaction found for transaction marked with propagation 'mandatory'"
                            + "|^Executing an update/delete query$");

    /** 只比较异常的文字，没有 Spring 依赖的课也能编译。 */
    private static Result transaction(Throwable thrown) {
        List<Throwable> chain = chain(thrown);
        for (Throwable item : chain) {
            if (!NO_TRANSACTION.matcher(String.valueOf(item.getMessage())).find()) continue;
            String at = innermost(chain);
            return new Result(
                    "这里要在事务里运行，调用时却没有事务：方法或类上写 @Transactional。"
                            + "写了的话，看看是不是同一个类里的方法直接调用的，那样不经过 Spring 的代理，注解不起作用",
                    "在事务里运行",
                    (at == null ? "" : at + "：") + rawSummary(item));
        }
        return null;
    }

    private static List<Throwable> chain(Throwable thrown) {
        List<Throwable> chain = new ArrayList<>();
        for (Throwable next = thrown; next != null && !chain.contains(next); next = next.getCause()) chain.add(next);
        return chain;
    }

    /** 最里层的异常里有练习代码的那一行 */
    private static String innermost(List<Throwable> chain) {
        String at = null;
        for (Throwable item : chain) {
            String found = locate(item.getStackTrace());
            if (found != null) at = found;
        }
        return at;
    }

    /** 练习代码里抛出的「跳过这条用例」；判题代码自己跳过的返回 null。 */
    static Result skippedByLearner(Throwable cause) {
        String at = innermost(chain(cause));
        return at == null
                ? null
                : new Result(
                        "你的代码让判题跳过了这条要求",
                        "代码运行结束，由判题检查结果",
                        at + "：抛出了 " + cause.getClass().getSimpleName());
    }

    /** 异常是不是判题代码自己碰到的：去掉 JDK 的方法以后，最里面的一层是判题代码。 */
    private static boolean fromJudge(Throwable thrown) {
        for (StackTraceElement frame : thrown.getStackTrace()) {
            String module = frame.getModuleName();
            if (module != null && (module.startsWith("java.") || module.startsWith("jdk."))) continue;
            try {
                var source =
                        Class.forName(frame.getClassName(), false, Thread.currentThread().getContextClassLoader())
                                .getProtectionDomain()
                                .getCodeSource();
                // 判题代码和 lesson-kit-java 都编译到 test-classes；框架在 jar 里，练习在 classes 里
                return source == null || source.getLocation().getPath().replaceAll("/$", "").endsWith("/test-classes");
            } catch (ClassNotFoundException | LinkageError e) {
                return false;
            }
        }
        return true;
    }

    /**
     * static 字段或 static 代码块抛出异常：第一次用到这个类时是 ExceptionInInitializerError，
     * 之后每次都是 NoClassDefFoundError，原来的异常只剩一行文字。两种写成一样的说明。
     */
    private static Result classInit(Throwable thrown) {
        for (Throwable current = thrown; current != null; current = current.getCause()) {
            if (!(current instanceof ExceptionInInitializerError)) continue;
            Throwable cause = current.getCause();
            String at = locate((cause == null ? current : cause).getStackTrace());
            String what = cause == null ? String.valueOf(current.getMessage()) : rawSummary(cause);
            Matcher saved =
                    Pattern.compile("^Exception (?:\\w+\\.)*(\\S+)(.*) \\[in thread .*]$", Pattern.DOTALL).matcher(what);
            if (cause == null && saved.find()) what = saved.group(1) + saved.group(2);
            return new Result(
                    "类没能初始化：它的 static 字段或 static 代码块抛出了异常，这个类从此都用不了",
                    "static 部分正常运行结束",
                    (at == null ? "" : at + "：") + what);
        }
        return null;
    }

    private static Result assertion(AssertionError error) {
        if (error instanceof AssertionFailedError failed
                && failed.isExpectedDefined()
                && failed.isActualDefined()) {
            Matcher matcher = EXPECTED_BUT_WAS.matcher(String.valueOf(error.getMessage()));
            String note = matcher.find() ? junitWords(matcher.group(1).trim()) : "";
            return new Result(
                    note.isEmpty() ? "结果和要求不一致" : note,
                    failed.getExpected().getStringRepresentation(),
                    failed.getActual().getStringRepresentation());
        }
        String text = String.valueOf(error.getMessage()).strip();
        Matcher matcher = EXPECTED_BUT_WAS.matcher(text);
        if (matcher.find()) {
            String subject = junitWords(matcher.group(1).trim());
            return new Result(
                    subject.isEmpty() ? "结果和要求不一致" : subject + "：结果和要求不一致",
                    matcher.group(2),
                    matcher.group(3));
        }
        Matcher labelled =
                Pattern.compile("^(.+?)\\n期望[：:] ?(.*?)\\n实际[：:] ?(.*)$", Pattern.DOTALL).matcher(text);
        if (labelled.find()) {
            return new Result(labelled.group(1), labelled.group(2), labelled.group(3));
        }
        Matcher nothing =
                Pattern.compile("Expected (?:\\w+\\.)*(\\S+) to be thrown, but nothing was thrown").matcher(text);
        if (nothing.find()) {
            return new Result("应该抛出异常，代码却正常结束了", "抛出 " + nothing.group(1), "没有抛出异常");
        }
        return new Result("判题的检查没有通过", "满足这条要求", text);
    }

    /** JUnit 自己写的英文说明换成中文，判题代码里写的说明原样保留。 */
    private static String junitWords(String subject) {
        return subject.replace("Unexpected exception type thrown,", "抛出的异常类型不对")
                .replaceFirst("^(.*?) ==> (抛出的异常类型不对)$", "$1：$2");
    }

    /** 异常的类型、内容和练习代码里的位置，写在一行里。 */
    static String summary(Throwable thrown) {
        String at = locate(thrown.getStackTrace());
        return rawSummary(thrown) + (at == null ? "" : "（" + at + "）");
    }

    private static String rawSummary(Throwable thrown) {
        String message = thrown.getMessage();
        String type = thrown.getClass().getSimpleName();
        return message == null || message.isBlank() ? type : type + ": " + message.strip();
    }

    private record Recursion(String note, String at) {}

    /** 从调用栈里找出反复出现的练习方法。栈里最靠里的一层可能停在别处，取第二次出现的那一行。 */
    private static Recursion recursion(StackTraceElement[] stack) {
        Map<String, Integer> methods = new LinkedHashMap<>();
        String at = null;
        for (int i = 0; i < Math.min(stack.length, 200); i++) {
            StackTraceElement frame = stack[i];
            String source = locate(new StackTraceElement[] {frame});
            if (source == null) continue;
            String type = frame.getClassName().substring(frame.getClassName().lastIndexOf('.') + 1);
            String method = "<init>".equals(frame.getMethodName()) ? "new " + type : type + "." + frame.getMethodName();
            if (methods.merge(method.replace('$', '.'), 1, Integer::sum) == 2 && at == null) at = source;
        }
        List<String> repeated =
                methods.entrySet().stream().filter(entry -> entry.getValue() > 2).map(Map.Entry::getKey).toList();
        if (repeated.isEmpty()) return null;
        String who =
                repeated.size() == 1
                        ? repeated.get(0) + " 一直在调用自己，停不下来，调用栈用完了"
                        : String.join("、", repeated) + " 互相调用，停不下来，调用栈用完了";
        return new Recursion(who + "：检查停下来的条件；想调用字段或父类里同名的方法，要写 字段.方法() 或 super.方法()", at);
    }

    /** JDK 会在空指针异常里用英文写明哪个变量是 null，换成中文。 */
    private static final class NullPointer {
        private static final Pattern MESSAGE =
                Pattern.compile("^(Cannot .+?)(?: because (the return value of )?\"(.+)\" is null)?$", Pattern.DOTALL);
        private static final Pattern UNBOX = Pattern.compile("\"java\\.lang\\.(\\w+)\\.(\\w+)Value\\(\\)\"");
        private static final Pattern QUOTED = Pattern.compile("\"(.+)\"");

        static String describe(Throwable thrown) {
            Matcher message = MESSAGE.matcher(String.valueOf(thrown.getMessage()));
            if (!message.matches()) {
                StackTraceElement[] stack = thrown.getStackTrace();
                boolean checked = stack.length > 0 && "requireNonNull".equals(stack[0].getMethodName());
                return checked
                        ? "这里不接受 null，传进来的值却是 null（List.of、Map.of、Objects.requireNonNull 都会检查）"
                        : known(thrown);
            }
            String action = action(message.group(1));
            if (message.group(3) == null) return "用到了 null：" + action;
            String subject = simple(message.group(3));
            if (message.group(2) != null) return "用到了 null：" + subject + " 返回了 null，却" + action;
            // 没有调试信息时，JDK 只知道是第几个局部变量
            if (subject.matches("<(?:local|parameter)\\d+>")) return "用到了 null：有一个变量是 null，却" + action;
            return "用到了 null："
                    + (subject.startsWith("this.") ? "字段 " + subject + " 是 null（" + whyFieldIsNull(thrown) + "）" : subject + " 是 null")
                    + "，却"
                    + action;
        }

        /** Spring 的代理继承了这个类，但没有执行它的构造方法。final 方法不能被代理接管，读到的是代理自己的空字段。 */
        private static String whyFieldIsNull(Throwable thrown) {
            StackTraceElement top = thrown.getStackTrace()[0];
            try {
                ClassLoader loader = Thread.currentThread().getContextClassLoader();
                Class.forName("org.springframework.aop.framework.AopProxy", false, loader);
                for (var method : Class.forName(top.getClassName(), false, loader).getDeclaredMethods()) {
                    if (method.getName().equals(top.getMethodName())
                            && java.lang.reflect.Modifier.isFinal(method.getModifiers())) {
                        return "构造方法赋过值的话，原因是 " + method.getName() + " 方法写了 final：Spring 的代理没法接管它，读到的是代理自己的空字段，去掉 final";
                    }
                }
            } catch (ClassNotFoundException | LinkageError e) {
                // 没有用 Spring
            }
            return "构造方法里给它赋值了吗";
        }

        private static String action(String text) {
            Matcher unbox = UNBOX.matcher(text);
            if (unbox.find()) return "把它当作 " + unbox.group(2) + " 用（" + unbox.group(1) + " 可以是 null，" + unbox.group(2) + " 不行）";
            Matcher quoted = QUOTED.matcher(text);
            String name = quoted.find() ? simple(quoted.group(1)) : "";
            if (text.startsWith("Cannot invoke")) return "调用了它的 " + name;
            if (text.startsWith("Cannot read field")) return "读了它的字段 " + name;
            if (text.startsWith("Cannot assign field")) return "给它的字段 " + name + " 赋值";
            if (text.startsWith("Cannot read the array length")) return "取了它的 length";
            if (text.startsWith("Cannot load from")) return "从这个数组里取元素";
            if (text.startsWith("Cannot store to")) return "往这个数组里存元素";
            if (text.startsWith("Cannot throw")) return "用 throw 抛出它";
            if (text.startsWith("Cannot enter synchronized")) return "用 synchronized 锁它";
            return "用了它";
        }

        /** 去掉包名：java.util.Map.get(Object) 写成 Map.get(Object) */
        private static String simple(String name) {
            return name.replaceAll("(?<![\\w.])(?:[a-z_]\\w*\\.)+(?=[A-Z])", "");
        }
    }

    private static String known(Throwable thrown) {
        for (Class<?> type = thrown.getClass(); type != null; type = type.getSuperclass()) {
            for (String[] entry : KNOWN) {
                if (entry[0].equals(type.getName())) return entry[1];
            }
        }
        return null;
    }

    /** 去掉反射、异步任务和静态初始化包在外面的那层异常。 */
    private static Throwable unwrap(Throwable thrown) {
        Throwable current = thrown;
        while (current.getCause() != null
                && (current instanceof java.lang.reflect.InvocationTargetException
                        || current instanceof java.lang.reflect.UndeclaredThrowableException
                        || current instanceof java.util.concurrent.ExecutionException
                        || current instanceof java.util.concurrent.CompletionException
                        || current.getClass().getName().endsWith("servlet.ServletException"))) {
            current = current.getCause();
        }
        return current;
    }

    /** 调用栈里最靠里的练习代码，如「workspace/9.1/src/main/java/lesson/App.java 第 12 行」。 */
    static String locate(StackTraceElement[] stack) {
        for (StackTraceElement frame : stack) {
            if (frame.getFileName() == null) continue;
            String name = frame.getClassName();
            int dot = name.lastIndexOf('.');
            String key = (dot < 0 ? "" : name.substring(0, dot + 1).replace('.', '/')) + frame.getFileName();
            String source = SOURCES.get(key);
            if (source != null) return DISPLAY + source + " 第 " + frame.getLineNumber() + " 行";
        }
        return null;
    }

    static String stackTrace(Throwable thrown) {
        StringWriter writer = new StringWriter();
        thrown.printStackTrace(new PrintWriter(writer));
        String text = writer.toString();
        return text.length() > 20_000 ? text.substring(0, 20_000) + "\n……" : text;
    }

    private static Map<String, String> findSources() {
        Map<String, String> found = new HashMap<>();
        String stage = System.getenv("MLL_JUDGE_STAGE");
        if (stage == null) return found;
        Path root = Path.of(stage);
        String main = "src/main/java/";
        try {
            Files.walkFileTree(
                    root,
                    new SimpleFileVisitor<>() {
                        @Override
                        public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                            return dir.getFileName().toString().equals("target")
                                    ? FileVisitResult.SKIP_SUBTREE
                                    : FileVisitResult.CONTINUE;
                        }

                        @Override
                        public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                            String path = root.relativize(file).toString().replace('\\', '/');
                            int start = path.indexOf(main);
                            if (start >= 0 && path.endsWith(".java")) {
                                found.put(path.substring(start + main.length()), path);
                            }
                            return FileVisitResult.CONTINUE;
                        }
                    });
        } catch (IOException e) {
            // 找不到源码时只是不显示位置
        }
        return found;
    }

    /** Spring 应用没能启动时，真正的原因在最里层的异常里。只比较类名，没有 Spring 依赖的课也能编译。 */
    private static final class Spring {
        private static final Pattern BEAN = Pattern.compile("No qualifying bean of type '([^']+)'");

        /** 第一次启动失败后，Spring 对后面的用例只说「不再尝试」，沿用第一次的说明 */
        private static Result first;

        static Result startupFailure(Throwable thrown) {
            String text = String.valueOf(thrown.getMessage());
            if (text.startsWith("ApplicationContext failure threshold") && first != null) return first;
            if (!(thrown instanceof IllegalStateException && text.startsWith("Failed to load ApplicationContext"))) {
                return null;
            }
            first = describe(thrown, "Spring 应用没能启动", "应用能正常启动");
            return first;
        }

        /** 应用启动以后，用到某个 Bean 时才发现创建不了 */
        static Result beanFailure(Throwable thrown) {
            Throwable outer = unwrap(thrown);
            for (Class<?> type = outer.getClass(); type != null; type = type.getSuperclass()) {
                if (type.getName().equals("org.springframework.beans.BeansException")) {
                    return describe(outer, "Spring 没能创建 Bean", "用到的 Bean 都能创建");
                }
            }
            return null;
        }

        private static Result describe(Throwable thrown, String what, String expected) {
            List<Throwable> chain = chain(thrown);
            Throwable cause = chain.get(chain.size() - 1);
            String at = innermost(chain);
            Result known = missingBean(chain, what, expected);
            if (known == null) known = binding(chain, what);
            if (known == null) known = circular(chain, what);
            if (known == null) known = new Result(what + reason(cause), expected, rawSummary(cause));
            return at == null ? known : new Result(known.message(), known.expected(), at + "：" + known.actual());
        }

        private static final Pattern CREATING = Pattern.compile("^Error creating bean with name '([^']+)'");
        private static final Pattern BINDING =
                Pattern.compile("^Failed to bind properties under '([^']+)' to (?:[a-z]\\w*\\.)*(\\S+)$");
        private static final Pattern REJECTED =
                Pattern.compile("on field '([^']+)': rejected value \\[(.*?)];.*?default message \\[([^\\[\\]]*)](?=\\s|;|$)", Pattern.DOTALL);
        private static final Pattern PLACEHOLDER = Pattern.compile("Could not resolve placeholder '([^']+)'");

        /** 外层到里层依次在创建的 Bean，如 agentRunner、toolService */
        private static List<String> creating(List<Throwable> chain) {
            List<String> names = new ArrayList<>();
            for (Throwable item : chain) {
                Matcher name = CREATING.matcher(String.valueOf(item.getMessage()));
                if (name.find()) names.add(name.group(1));
            }
            return names;
        }

        private static Result missingBean(List<Throwable> chain, String what, String expected) {
            Throwable cause = chain.get(chain.size() - 1);
            Matcher bean = BEAN.matcher(String.valueOf(cause.getMessage()));
            if (!cause.getClass().getSimpleName().equals("NoSuchBeanDefinitionException") || !bean.find()) return null;
            String type = bean.group(1);
            String name = type.substring(type.lastIndexOf('.') + 1);
            List<String> creating = creating(chain);
            return new Result(
                    what
                            + "：容器里没有 "
                            + name
                            + " 类型的 Bean。"
                            + (type.startsWith("java")
                                    ? "它是 Java 自带的类，要在 @Configuration 类里写一个返回它的 @Bean 方法；写了的话，检查类上有没有 @Configuration"
                                    : type.startsWith("org.springframework.")
                                    ? "它由 Spring Boot 按配置自动创建：检查 application.yml 里对应的那一段有没有漏写、缩进和名字对不对"
                                            + (name.equals("ClientRegistrationRepository")
                                                    ? "，这里是 spring.security.oauth2.client.registration"
                                                    : "")
                                    : "检查类上有没有 @Component、@Service，或者 @Configuration 类里有没有返回它的 @Bean 方法"),
                    expected,
                    (creating.isEmpty() ? "" : "创建 " + creating.get(creating.size() - 1) + " 时")
                            + "没有找到类型是 "
                            + type
                            + " 的 Bean");
        }

        /** 配置文件里的值和要求的类型对不上，或没通过校验 */
        private static Result binding(List<Throwable> chain, String what) {
            Throwable cause = chain.get(chain.size() - 1);
            Matcher bound = null;
            for (Throwable item : chain) {
                String text = String.valueOf(item.getMessage());
                Matcher rejected = REJECTED.matcher(text);
                if (item.getClass().getSimpleName().equals("BindValidationException") && rejected.find()) {
                    List<String> fields = new ArrayList<>();
                    do {
                        fields.add(rejected.group(1) + " 的值是 " + rejected.group(2) + "，要求：" + rejected.group(3));
                    } while (rejected.find());
                    return new Result(what + "：配置的值没有通过校验", "配置的值满足类上写的校验注解", String.join("\n", fields));
                }
                Matcher missing = PLACEHOLDER.matcher(text);
                if (missing.find()) {
                    return new Result(
                            what + "：没有配置项 " + missing.group(1),
                            "用到的配置项都有值，或者写了默认值 ${" + missing.group(1) + ":默认值}",
                            "配置文件和环境变量里都没有 " + missing.group(1));
                }
                Matcher found = BINDING.matcher(text);
                // 里层写的是具体的那一项，外层只写了整个配置类
                if (found.find()) bound = found;
            }
            if (bound == null) return null;
            String note = known(cause);
            return new Result(
                    what + "：配置项 " + bound.group(1) + " 的值不对" + (note == null ? "" : "，" + note),
                    bound.group(1) + " 能转成 " + bound.group(2),
                    rawSummary(cause));
        }

        private static Result circular(List<Throwable> chain, String what) {
            Throwable cause = chain.get(chain.size() - 1);
            if (!cause.getClass().getSimpleName().equals("BeanCurrentlyInCreationException")) return null;
            List<String> creating = creating(chain);
            if (creating.isEmpty()) return null;
            List<String> cycle = creating.subList(creating.indexOf(creating.get(creating.size() - 1)), creating.size());
            return new Result(
                    what + "：几个 Bean 互相依赖，形成了循环。把它们都要用的部分拆到另一个类里，让依赖只朝一个方向",
                    "Bean 之间没有循环依赖",
                    cycle.size() < 2 ? cycle.get(0) + " 依赖的 Bean 又依赖它自己" : String.join(" → ", cycle));
        }

        private static String reason(Throwable cause) {
            String type = cause.getClass().getSimpleName();
            Matcher sealed = Pattern.compile("^Cannot subclass final class (?:\\w+\\.)*(\\S+)$").matcher(String.valueOf(cause.getMessage()));
            if (sealed.find()) {
                return "：" + sealed.group(1) + " 写了 final，Spring 没法生成它的代理（切面、@Transactional、@Async 都靠代理），去掉 final";
            }
            String text = String.valueOf(cause.getMessage());
            if (text.startsWith("A filter chain that matches any request")) {
                return "：有一条过滤器链匹配所有请求，排在它后面的永远用不到。写了 securityMatcher 的链 @Order 的数字要更小，排在前面";
            }
            if (text.matches("Can't configure \\w+ after anyRequest")) {
                return "：anyRequest() 匹配剩下的全部请求，要写在最后，requestMatchers(…) 都放在它前面";
            }
            Matcher provider = Pattern.compile("^(?:Provider ID must be specified for client registration|Unknown provider ID) '([^']+)'").matcher(text);
            if (provider.find()) {
                return "：application.yml 的 spring.security.oauth2.client.provider 下面没有 " + provider.group(1)
                        + "，registration 和 provider 里要用同一个名字";
            }
            return switch (type) {
                case "NoSuchBeanDefinitionException" -> "：容器里没有需要的 Bean，检查类上有没有 @Component、@Service，或 @Bean 方法";
                case "NoUniqueBeanDefinitionException" -> "：同一个类型有好几个 Bean，Spring 不知道该用哪个";
                case "PortInUseException" -> "：端口被占用";
                case "BeanDefinitionOverrideException" -> "：两个 Bean 用了同一个名字";
                default -> {
                    String note = cause instanceof java.net.BindException ? "端口被占用" : known(cause);
                    yield note == null ? "" : "：" + note;
                }
            };
        }
    }
}
