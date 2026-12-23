package com.mll.events;

import com.mll.events.RunEvent.MessageDelta;
import com.mll.events.RunEvent.RunCompleted;
import com.mll.events.RunEvent.RunFailed;
import com.mll.events.RunEvent.ToolRequested;
import com.sun.source.tree.BindingPatternTree;
import com.sun.source.tree.CaseLabelTree;
import com.sun.source.tree.CaseTree;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.DefaultCaseLabelTree;
import com.sun.source.tree.ExpressionTree;
import com.sun.source.tree.IdentifierTree;
import com.sun.source.tree.InstanceOfTree;
import com.sun.source.tree.MemberReferenceTree;
import com.sun.source.tree.MemberSelectTree;
import com.sun.source.tree.MethodInvocationTree;
import com.sun.source.tree.NewClassTree;
import com.sun.source.tree.ParenthesizedTree;
import com.sun.source.tree.PatternCaseLabelTree;
import com.sun.source.tree.SwitchExpressionTree;
import com.sun.source.tree.SwitchTree;
import com.sun.source.tree.Tree;
import com.sun.source.util.JavacTask;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.TypeElement;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.ExecutableType;
import javax.lang.model.type.IntersectionType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.type.TypeVariable;
import javax.lang.model.util.ElementFilter;
import javax.lang.model.util.Elements;
import javax.lang.model.util.Types;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("事件拒绝值为 null 的字段，创建之后不受外面那份参数的影响")
    void eventsAreClosedToOutside() {
        ToolName tool = new ToolName("save_note");
        rejects("MessageDelta 的 runId 是 null", () -> new MessageDelta(null, "你好"));
        rejects("MessageDelta 的 text 是 null", () -> new MessageDelta("run_1", null));
        rejects("ToolRequested 的 runId 是 null", () -> new ToolRequested(null, tool, Map.of(), false));
        rejects("ToolRequested 的 tool 是 null", () -> new ToolRequested("run_1", null, Map.of(), false));
        rejects("ToolRequested 的 arguments 是 null", () -> new ToolRequested("run_1", tool, null, false));
        rejects("RunCompleted 的 runId 是 null", () -> new RunCompleted(null, "好了"));
        rejects("RunCompleted 的 output 是 null", () -> new RunCompleted("run_1", null));
        rejects("RunFailed 的 runId 是 null", () -> new RunFailed(null, "timeout", "超时"));
        rejects("RunFailed 的 code 是 null", () -> new RunFailed("run_1", null, "超时"));
        rejects("RunFailed 的 message 是 null", () -> new RunFailed("run_1", "timeout", null));

        Map<String, String> arguments = new HashMap<>(Map.of("title", "差旅"));
        ToolRequested requested = new ToolRequested("run_1", tool, arguments, true);
        arguments.put("title", "改掉了");
        arguments.put("extra", "多出来的");
        Grade.equal("创建事件之后修改原来的 Map，事件里的参数跟着变了", Map.of("title", "差旅"), requested.arguments());
        try {
            requested.arguments().put("extra", "多出来的");
        } catch (UnsupportedOperationException expected) {
            // 返回不能修改的 Map，符合要求
        }
        Grade.equal("拿到 arguments() 之后还能改动事件里的参数", Map.of("title", "差旅"), requested.arguments());
    }

    @Test
    @DisplayName("describe 给每种事件一句说明，需要批准的工具单独说明")
    void describe() {
        ToolName tool = new ToolName("save_note");
        Map<String, String> arguments = Map.of("title", "差旅", "content", "每晚 600 元");
        Grade.equal("MessageDelta 的说明不对", "文字：你好", EventText.describe(new MessageDelta("run_1", "你好")));
        Grade.equal(
                "不需要批准的 ToolRequested 说明不对",
                "调用工具：save_note，2 个参数",
                EventText.describe(new ToolRequested("run_1", tool, arguments, false)));
        Grade.equal(
                "需要批准的 ToolRequested 说明不对",
                "等待批准：save_note",
                EventText.describe(new ToolRequested("run_1", tool, arguments, true)));
        Grade.equal("RunCompleted 的说明不对", "完成：已保存", EventText.describe(new RunCompleted("run_1", "已保存")));
        Grade.equal(
                "RunFailed 的说明不对",
                "失败：模型没有响应（llm_timeout）",
                EventText.describe(new RunFailed("run_1", "llm_timeout", "模型没有响应")));
    }

    @Test
    @DisplayName("新增一种事件而 describe 没有处理时，代码编译不过")
    void describeIsExhaustive() throws Exception {
        Grade.check(
                RunEvent.class.isSealed(),
                "RunEvent 还是普通接口，任何地方都能再加一种事件，编译器不知道一共有几种",
                "RunEvent 是 sealed 接口",
                "没有写 sealed");
        // 在练习源码的副本里多加一种事件，describe 不动，看编译器会不会逼着它处理；接口分了几层时每层都试
        for (String parent : eventInterfaces()) {
            Path copy = Files.createTempDirectory("mll-extra-event-");
            try {
                List<Path> files = copySources(copy);
                addExtraEvent(files, parent);
                if (describeMustChange(files) || describedByTheEvent(files, copy.resolve("out"), parent)) continue;
                throw Grade.failure(
                        "多加一种事件，describe 没有处理它，编译器却没有要求它处理：检查它的 switch 有没有 default，或者是不是用了 if",
                        "编译器指出 describe 没有覆盖所有情况",
                        "describe 不用改就能编译，新事件会不声不响地走进兜底的分支");
            } finally {
                delete(copy);
            }
        }
    }

    @Test
    @DisplayName("ToolName 忽略大小写相等，放进 HashSet 只算一个")
    void toolNameEquality() {
        ToolName lower = new ToolName("save_note");
        ToolName mixed = new ToolName("Save_Note");
        Grade.equal("new ToolName(\"save_note\").equals(new ToolName(\"Save_Note\")) 的结果不对", true, lower.equals(mixed));
        Grade.equal("反过来比较，结果应当一样", true, mixed.equals(lower));
        Object asObject = mixed;
        Grade.check(
                lower.equals(asObject),
                "变量声明为 Object 时，equals 返回了 false：参数写成 equals(ToolName) 是重载，要写 equals(Object)，加上 @Override",
                "equals 返回 true",
                "equals 返回 false");
        Grade.equal("不同的工具名不应当相等", false, lower.equals(new ToolName("calculator")));
        Grade.equal("和 null 比较应当是 false", false, lower.equals(null));
        Object text = "save_note";
        Grade.equal("和字符串比较应当是 false：字符串的 equals 不认识 ToolName，两边结果要一致", false, lower.equals(text));
        Set<ToolName> tools = new HashSet<>(Arrays.asList(lower, mixed, new ToolName("calculator")));
        Grade.equal("save_note、Save_Note、calculator 放进 HashSet 应当剩 2 个，看看 hashCode 和 equals 用的是不是同一份数据", 2, tools.size());
        // 有些字母 equalsIgnoreCase 认为相同，转成小写却不同
        String[][] pairs = {{"I", "\u0131"}, {"K", "\u212A"}, {"i", "\u0130"}, {"S", "\u017F"}};
        for (String[] pair : pairs) {
            ToolName one = new ToolName(pair[0]);
            ToolName two = new ToolName(pair[1]);
            Grade.check(
                    !one.equals(two) || one.hashCode() == two.hashCode(),
                    "工具名 " + pair[0] + " 和 " + pair[1] + " 被判为相等，hashCode 却不同：两个方法要用同一份转换过的数据",
                    "相等的两个对象 hashCode 也相同",
                    "hashCode 不同");
        }
        Grade.equal("toString 应当保留原来的写法", "Save_Note", mixed.toString());
    }

    @Test
    @DisplayName("Envelope 记得住里面是哪种事件，不收小于 1 的序号和 null 事件")
    void envelopeKeepsType() throws Exception {
        Object code = run(
                "从 Envelope<RunFailed> 里取出事件，应当直接就是 RunFailed",
                "Envelope<RunFailed> first = new Envelope<>(1, new RunFailed(\"run_1\", \"llm_timeout\", \"超时\"));",
                "return first.event().code();");
        Grade.equal("取出来的事件不对", "llm_timeout", code);
        rejected("Envelope 里只能放事件，不能放别的类型", "Envelope<String> wrong = null;", "return wrong;");
        for (long seq : new long[] {0, -1, Long.MIN_VALUE}) {
            Object message = run(
                    "Envelope 应当拒绝小于 1 的序号",
                    "try {",
                    "    new Envelope<>(" + seq + "L, new RunCompleted(\"run_1\", \"好了\"));",
                    "    return \"没有抛出异常\";",
                    "} catch (IllegalArgumentException error) {",
                    "    return \"抛出 IllegalArgumentException\";",
                    "}");
            Grade.equal("new Envelope<>(" + seq + ", …) 应当被拒绝", "抛出 IllegalArgumentException", message);
        }
        Object missing = run(
                "Envelope 应当拒绝值为 null 的事件",
                "try {",
                "    new Envelope<RunEvent>(1, null);",
                "    return \"没有抛出异常\";",
                "} catch (NullPointerException | IllegalArgumentException error) {",
                "    return \"抛出了异常\";",
                "}");
        Grade.equal("new Envelope<>(1, null) 应当被拒绝", "抛出了异常", missing);
    }

    @Test
    @DisplayName("select 按类型挑出事件，返回的列表就是那种类型")
    void selectByType() throws Exception {
        Object text;
        try {
            text = selectDeltas();
        } catch (ClassCastException error) {
            throw Grade.failure(
                    "select 返回的列表里混进了别的事件，取出来时才出错：放进去之前先检查每个事件的类型",
                    "列表里都是 MessageDelta",
                    "里面有别的类型，抛出 ClassCastException");
        }
        Grade.equal("挑出来的事件不对", "你好 2", text);
        Object all = run(
                "select 应当也能接收 List<MessageDelta> 这样更具体的列表",
                "List<MessageDelta> events = List.of(new MessageDelta(\"run_1\", \"你\"));",
                "List<RunEvent> all = EventLog.select(events, RunEvent.class);",
                "return all.size() + \" \" + EventLog.select(events, RunFailed.class).size();");
        Grade.equal("按 RunEvent 挑应当得到全部，按 RunFailed 挑应当是空的", "1 0", all);
        rejected(
                "按 RunFailed 挑出来的列表，不应当能赋给 List<MessageDelta>",
                "List<RunEvent> events = List.of();",
                "List<MessageDelta> wrong = EventLog.select(events, RunFailed.class);",
                "return wrong;");
    }

    @Test
    @DisplayName("copyAll 能把具体事件的列表加进更宽的列表，反过来编译不过")
    void copyAllDirections() throws Exception {
        Object sizes = run(
                "copyAll 应当能从 List<MessageDelta> 加进 List<RunEvent> 和 List<Object>",
                "List<MessageDelta> deltas = List.of(new MessageDelta(\"run_1\", \"你\"), new MessageDelta(\"run_1\", \"好\"));",
                "List<RunEvent> events = new ArrayList<>(List.of(new RunCompleted(\"run_0\", \"完\")));",
                "List<Object> objects = new ArrayList<>();",
                "EventLog.copyAll(deltas, events);",
                "EventLog.copyAll(events, objects);",
                "return events.size() + \" \" + objects.size() + \" \" + ((MessageDelta) objects.get(2)).text();");
        Grade.equal("复制的结果不对：先加 2 条到已有 1 条的列表，再把 3 条加进空列表", "3 3 好", sizes);
        rejected(
                "把 List<RunEvent> 加进 List<MessageDelta> 应当编译不过，否则里面会混进别的事件",
                "List<RunEvent> events = List.of();",
                "List<MessageDelta> deltas = new ArrayList<>();",
                "EventLog.copyAll(events, deltas);",
                "return deltas;");
    }

    @Test
    @DisplayName("EventBus 按类型分发，登记父类型的处理函数能收到所有子类型")
    void busDelivers() throws Exception {
        Object seen = run(
                "on 应当让处理函数直接拿到登记的那种事件，也能接收处理父类型的函数",
                "List<String> seen = new ArrayList<>();",
                "Consumer<RunEvent> any = event -> seen.add(\"任意 \" + event.runId());",
                "EventBus bus = new EventBus();",
                "bus.on(RunFailed.class, failed -> seen.add(\"失败 \" + failed.code()));",
                "bus.on(RunCompleted.class, any);",
                "bus.on(RunEvent.class, event -> seen.add(\"全部 \" + event.runId()));",
                "bus.publish(new RunFailed(\"r1\", \"timeout\", \"超时\"));",
                "bus.publish(new RunCompleted(\"r2\", \"好了\"));",
                "bus.publish(new MessageDelta(\"r3\", \"你好\"));",
                "return String.join(\"，\", seen);");
        Grade.equal("收到的事件不对，应当按登记的顺序调用", "失败 timeout，全部 r1，任意 r2，全部 r2，全部 r3", seen);
        rejected(
                "登记 RunFailed，却给一个只会处理 RunCompleted 的函数，应当编译不过",
                "Consumer<RunCompleted> done = completed -> {};",
                "new EventBus().on(RunFailed.class, done);",
                "return null;");
    }

    // ---- 下面是判题用的辅助方法 ----

    private static Object selectDeltas() throws Exception {
        return run(
                "select(events, MessageDelta.class) 应当返回 List<MessageDelta>",
                "List<RunEvent> events = List.of(new MessageDelta(\"run_1\", \"你\"), new RunCompleted(\"run_1\", \"完\"),",
                "        new MessageDelta(\"run_1\", \"好\"));",
                "List<MessageDelta> deltas = EventLog.select(events, MessageDelta.class);",
                "String text = \"\";",
                "for (MessageDelta delta : deltas) text += delta.text();",
                "return text + \" \" + deltas.size();");
    }

    private static void rejects(String what, Runnable create) {
        try {
            create.run();
        } catch (NullPointerException | IllegalArgumentException expected) {
            return;
        }
        throw Grade.failure(
                what + "，事件却创建成功了", "抛出 NullPointerException 或 IllegalArgumentException", "没有抛出异常");
    }

    private static List<Path> copySources(Path copy) throws IOException {
        Path sources = Path.of("src/main/java");
        List<Path> files = new ArrayList<>();
        try (Stream<Path> found = Files.walk(sources)) {
            for (Path file : found.filter(path -> path.toString().endsWith(".java")).toList()) {
                Path to = copy.resolve(sources.relativize(file).toString());
                Files.createDirectories(to.getParent());
                Files.writeString(to, Files.readString(file, StandardCharsets.UTF_8));
                files.add(to);
            }
        }
        return files;
    }

    /** RunEvent，加上它下面再分出来的密封接口。 */
    private static List<String> eventInterfaces() throws IOException {
        List<Path> files = new ArrayList<>();
        try (Stream<Path> found = Files.walk(Path.of("src/main/java"))) {
            files.addAll(found.filter(path -> path.toString().endsWith(".java")).toList());
        }
        return analyze(files, (task, errors) -> {
            List<TypeElement> found = new ArrayList<>(List.of(task.getElements().getTypeElement(EVENT)));
            for (int i = 0; i < found.size(); i++) {
                for (TypeMirror item : found.get(i).getPermittedSubclasses()) {
                    TypeElement type = (TypeElement) task.getTypes().asElement(item);
                    boolean open = type.getKind() == ElementKind.INTERFACE && type.getModifiers().contains(Modifier.SEALED);
                    if (open && !found.contains(type)) found.add(type);
                }
            }
            return found.stream().map(type -> type.getQualifiedName().toString()).toList();
        });
    }

    private static final String EVENT = "com.mll.events.RunEvent";
    private static final String EXTRA = "GradeExtraEvent";

    /**
     * 多加一种事件，写在 parent 接口里面；写了 permits 就同时加进名单。
     * 接口里的抽象方法全部实现好，编译错误就只可能来自没有处理它的代码。
     */
    private static void addExtraEvent(List<Path> files, String parent) throws IOException {
        analyze(files, (task, errors) -> {
            Trees trees = Trees.instance(task);
            TypeElement type = task.getElements().getTypeElement(parent);
            TreePath path = trees.getPath(type);
            CompilationUnitTree unit = path.getCompilationUnit();
            ClassTree tree = (ClassTree) path.getLeaf();
            StringBuilder source = new StringBuilder(unit.getSourceFile().getCharContent(true));
            source.insert(
                    (int) trees.getSourcePositions().getEndPosition(unit, tree) - 1,
                    "\nrecord " + EXTRA + "() implements " + parent + " {\n" + implementations(task, type) + "}\n");
            if (!tree.getPermitsClause().isEmpty()) {
                long first = trees.getSourcePositions().getStartPosition(unit, tree.getPermitsClause().get(0));
                source.insert((int) first, parent + "." + EXTRA + ", ");
            }
            Files.writeString(Path.of(unit.getSourceFile().toUri()), source);
            return null;
        });
    }

    /** 实现 type 的全部抽象方法。父接口带类型参数时按代入后的类型写，几个父接口有同名方法时只写一个。 */
    private static String implementations(JavacTask task, TypeElement type) {
        Types types = task.getTypes();
        Map<String, TypeMirror> returns = new LinkedHashMap<>();
        Map<String, String> bodies = new LinkedHashMap<>();
        for (ExecutableElement method : ElementFilter.methodsIn(task.getElements().getAllMembers(type))) {
            if (!method.getModifiers().contains(Modifier.ABSTRACT)) continue;
            ExecutableType actual = (ExecutableType) types.asMemberOf((DeclaredType) type.asType(), method);
            String name = method.getSimpleName().toString();
            String key = name + actual.getParameterTypes().stream().map(item -> types.erasure(item).toString()).toList();
            TypeMirror result = actual.getReturnType();
            // 同名方法的返回类型一宽一窄时，窄的那个两边都满足
            if (returns.containsKey(key) && !isNarrower(types, result, returns.get(key))) continue;
            returns.put(key, result);
            bodies.put(key, implementation(name, actual));
        }
        return String.join("", bodies.values());
    }

    private static boolean isNarrower(Types types, TypeMirror one, TypeMirror other) {
        if (one.getKind() == TypeKind.VOID || other.getKind() == TypeKind.VOID) return false;
        return types.isSubtype(types.erasure(one), types.erasure(other)) && !types.isSameType(one, other);
    }

    private static String implementation(String name, ExecutableType type) {
        List<String> generics = new ArrayList<>();
        for (TypeVariable item : type.getTypeVariables()) {
            TypeMirror bound = item.getUpperBound();
            List<? extends TypeMirror> bounds =
                    bound instanceof IntersectionType several ? several.getBounds() : List.of(bound);
            generics.add(item + " extends " + bounds.stream().map(Object::toString).collect(Collectors.joining(" & ")));
        }
        List<String> parameters = new ArrayList<>();
        for (TypeMirror item : type.getParameterTypes()) parameters.add(item + " p" + parameters.size());
        String value = switch (type.getReturnType().getKind()) {
            case VOID -> "";
            case BOOLEAN -> "false";
            case BYTE, SHORT, INT, LONG, CHAR, FLOAT, DOUBLE -> "(" + type.getReturnType() + ") 0";
            // 字符串写成能认出来的内容，用来判断 describe 的结果是不是原样来自这个方法
            default -> type.getReturnType().toString().equals("java.lang.String") ? '"' + marker(name) + '"' : "null";
        };
        return "public " + (generics.isEmpty() ? "" : "<" + String.join(", ", generics) + "> ")
                + type.getReturnType() + " " + name + "(" + String.join(", ", parameters) + ") { return " + value + "; }\n";
    }

    private static String marker(String method) {
        return EXTRA + "." + method + "()";
    }

    /**
     * 多出一种事件之后，编译器会不会逼着 describe 处理它。
     * 从 describe 出发找到它用到的方法和字段，漏分支的错误落在这些代码里才算，别处的 switch 报错不算。
     */
    private static boolean describeMustChange(List<Path> files) throws IOException {
        return analyze(files, (task, errors) -> {
            Trees trees = Trees.instance(task);
            Set<Element> reached = reachedFromDescribe(task);
            for (Element item : reached) {
                TreePath path = trees.getPath(item);
                if (path != null && errors.stream().anyMatch(error -> isInside(trees, path, error))) return true;
            }
            // 新事件自己编译不过时，编译器不再检查有没有漏分支，这一条就没有结论，不能说成 describe 写错了
            Element extra = findExtra(task);
            TreePath own = extra == null ? null : trees.getPath(extra);
            boolean checked = errors.stream().anyMatch(error -> error.getCode().contains("not.exhaustive"));
            for (Diagnostic<? extends JavaFileObject> error : errors) {
                if (checked && (own == null || !isInside(trees, own, error))) continue;
                throw Grade.failure(
                        "判题没能完成这一条的检查：判题要给 RunEvent 多加一种事件，它放进你的接口里编译不过。这不说明 describe 写错了，把 RunEvent 改回和课文一样的方法再判",
                        "判题加的那种事件能编译",
                        "javac 的原文：" + message(List.of(error)));
            }
            return false;
        });
    }

    private static Element findExtra(JavacTask task) {
        List<Element> pending = new ArrayList<>(
                task.getElements().getPackageElement("com.mll.events").getEnclosedElements());
        while (!pending.isEmpty()) {
            Element item = pending.remove(pending.size() - 1);
            if (!(item instanceof TypeElement)) continue;
            if (item.getSimpleName().contentEquals(EXTRA)) return item;
            pending.addAll(item.getEnclosedElements());
        }
        return null;
    }

    private static boolean isInside(Trees trees, TreePath path, Diagnostic<? extends JavaFileObject> error) {
        CompilationUnitTree unit = path.getCompilationUnit();
        return error.getSource() != null
                && error.getSource().toUri().equals(unit.getSourceFile().toUri())
                && trees.getSourcePositions().getStartPosition(unit, path.getLeaf()) <= error.getPosition()
                && error.getPosition() < trees.getSourcePositions().getEndPosition(unit, path.getLeaf());
    }

    /**
     * describe 不用改也能编译，有一种情况是对的：说明由事件自己的抽象方法给出，新事件不写那个方法就编译不过。
     * 用到了抽象方法还不够。代码里有兜底的分支时，实际执行一次，结果要原样来自那个方法。
     */
    private static boolean describedByTheEvent(List<Path> files, Path out, String parent) throws Exception {
        List<String> methods = new ArrayList<>();
        boolean fallback = analyze(files, (task, errors) -> {
            Set<Element> reached = reachedFromDescribe(task);
            List<? extends Element> members = task.getElements().getAllMembers(task.getElements().getTypeElement(EVENT));
            for (Element item : reached) {
                boolean ofEvent = members.contains(item) && item.getModifiers().contains(Modifier.ABSTRACT);
                // runId() 每种事件本来就有，用到它不等于处理了新事件
                if (ofEvent && !item.getSimpleName().contentEquals("runId")) methods.add(item.getSimpleName().toString());
            }
            return hasFallback(task, reached);
        });
        if (methods.isEmpty()) return false;
        if (!fallback) return true;

        Files.createDirectories(out);
        if (!compile(files, out).isEmpty()) return false;
        // 不经过判题自己的类加载器，免得用上原来的 RunEvent
        URL[] urls = {out.toUri().toURL()};
        try (URLClassLoader loader = new URLClassLoader(urls, ClassLoader.getPlatformClassLoader())) {
            String binary = parent.replace("com.mll.events.", "").replace('.', '$');
            Constructor<?> create =
                    loader.loadClass("com.mll.events." + binary + "$" + EXTRA).getDeclaredConstructor();
            create.setAccessible(true);
            Object text = loader.loadClass("com.mll.events.EventText")
                    .getMethod("describe", loader.loadClass(EVENT))
                    .invoke(null, create.newInstance());
            return methods.stream().anyMatch(name -> marker(name).equals(text));
        } catch (InvocationTargetException error) {
            return false;
        }
    }

    /** 用到的代码里有没有给「其余事件」准备的分支：switch 的 default 和不挑类型的 case，还有 instanceof、getClass。 */
    private static boolean hasFallback(JavacTask task, Set<Element> reached) {
        Trees trees = Trees.instance(task);
        Types types = task.getTypes();
        TypeMirror event = types.erasure(task.getElements().getTypeElement(EVENT).asType());
        boolean[] found = {false};
        for (Element item : reached) {
            TreePath path = trees.getPath(item);
            if (path == null) continue;
            new TreePathScanner<Void, Void>() {
                private boolean isEvent(Tree node) {
                    TypeMirror type = trees.getTypeMirror(new TreePath(getCurrentPath(), node));
                    return type != null && type.getKind() == TypeKind.DECLARED && types.isSubtype(types.erasure(type), event);
                }

                /** 对事件本身，或者对事件的某个方法的结果做选择。 */
                private boolean selectsEvent(ExpressionTree node) {
                    ExpressionTree inner = node;
                    TreePath at = getCurrentPath();
                    while (inner instanceof ParenthesizedTree wrapped) {
                        at = new TreePath(at, inner);
                        inner = wrapped.getExpression();
                    }
                    TypeMirror type = trees.getTypeMirror(new TreePath(at, inner));
                    if (type != null && type.getKind() == TypeKind.DECLARED && types.isSubtype(types.erasure(type), event)) {
                        return true;
                    }
                    Element called = trees.getElement(new TreePath(at, inner));
                    return called instanceof ExecutableElement method
                            && method.getEnclosingElement() instanceof TypeElement owner
                            && (types.isSubtype(types.erasure(owner.asType()), event)
                                    || types.isSubtype(event, types.erasure(owner.asType())));
                }

                private void check(ExpressionTree selector, List<? extends CaseTree> cases) {
                    if (!selectsEvent(selector)) return;
                    for (CaseTree item : cases) {
                        for (CaseLabelTree label : item.getLabels()) {
                            if (label instanceof DefaultCaseLabelTree) found[0] = true;
                            if (label instanceof PatternCaseLabelTree pattern
                                    && pattern.getPattern() instanceof BindingPatternTree binding
                                    && coversAll(binding, item, label)) {
                                found[0] = true;
                            }
                        }
                    }
                }

                private boolean coversAll(BindingPatternTree binding, CaseTree item, CaseLabelTree label) {
                    TreePath at = new TreePath(new TreePath(new TreePath(getCurrentPath(), item), label), binding);
                    TypeMirror type = trees.getTypeMirror(new TreePath(at, binding.getVariable()));
                    return type != null && types.isSubtype(event, types.erasure(type));
                }

                @Override
                public Void visitSwitch(SwitchTree node, Void unused) {
                    check(node.getExpression(), node.getCases());
                    return super.visitSwitch(node, unused);
                }

                @Override
                public Void visitSwitchExpression(SwitchExpressionTree node, Void unused) {
                    check(node.getExpression(), node.getCases());
                    return super.visitSwitchExpression(node, unused);
                }

                @Override
                public Void visitInstanceOf(InstanceOfTree node, Void unused) {
                    if (isEvent(node.getExpression())) found[0] = true;
                    return super.visitInstanceOf(node, unused);
                }

                @Override
                public Void visitMethodInvocation(MethodInvocationTree node, Void unused) {
                    Element called = trees.getElement(getCurrentPath());
                    if (called != null && called.getSimpleName().contentEquals("getClass")) found[0] = true;
                    return super.visitMethodInvocation(node, unused);
                }
            }.scan(path, null);
        }
        return found[0];
    }

    /** describe 直接和间接用到的方法、构造器和字段。 */
    private static Set<Element> reachedFromDescribe(JavacTask task) {
        Trees trees = Trees.instance(task);
        Elements elements = task.getElements();
        List<ExecutableElement> all = methodsInSource(task);
        Set<Element> reached = new LinkedHashSet<>();
        for (ExecutableElement method : all) {
            if (method.getSimpleName().contentEquals("describe")
                    && method.getEnclosingElement().getSimpleName().contentEquals("EventText")) {
                reached.add(method);
            }
        }
        List<Element> pending = new ArrayList<>(reached);
        while (!pending.isEmpty()) {
            Element current = pending.remove(pending.size() - 1);
            Set<Element> next = usedBy(trees, trees.getPath(current));
            for (ExecutableElement method : all) {
                // 调用的是接口或父类的方法时，执行的可能是改写它的那一个
                if (current instanceof ExecutableElement parent
                        && elements.overrides(method, parent, (TypeElement) method.getEnclosingElement())) {
                    next.add(method);
                }
            }
            for (Element item : next) if (reached.add(item)) pending.add(item);
        }
        return reached;
    }

    private static List<ExecutableElement> methodsInSource(JavacTask task) {
        List<ExecutableElement> methods = new ArrayList<>();
        List<Element> pending = new ArrayList<>(
                task.getElements().getPackageElement("com.mll.events").getEnclosedElements());
        while (!pending.isEmpty()) {
            Element item = pending.remove(pending.size() - 1);
            if (item instanceof TypeElement type) pending.addAll(type.getEnclosedElements());
            if (item.getKind() == ElementKind.METHOD) methods.add((ExecutableElement) item);
        }
        return methods;
    }

    /** 这段代码用到的方法、构造器和字段。 */
    private static Set<Element> usedBy(Trees trees, TreePath path) {
        Set<Element> used = new LinkedHashSet<>();
        if (path == null) return used;
        new TreePathScanner<Void, Void>() {
            private void add() {
                Element item = trees.getElement(getCurrentPath());
                if (item == null) return;
                if (item instanceof ExecutableElement || item.getKind() == ElementKind.FIELD) used.add(item);
            }

            @Override
            public Void visitIdentifier(IdentifierTree node, Void unused) {
                add();
                return super.visitIdentifier(node, unused);
            }

            @Override
            public Void visitMemberSelect(MemberSelectTree node, Void unused) {
                add();
                return super.visitMemberSelect(node, unused);
            }

            @Override
            public Void visitMemberReference(MemberReferenceTree node, Void unused) {
                add();
                return super.visitMemberReference(node, unused);
            }

            @Override
            public Void visitNewClass(NewClassTree node, Void unused) {
                add();
                return super.visitNewClass(node, unused);
            }
        }.scan(path, null);
        return used;
    }

    private interface Analysis<R> {
        R read(JavacTask task, List<Diagnostic<? extends JavaFileObject>> errors) throws IOException;
    }

    /** 让编译器分析源码，不生成 class，再用它解析好的结果。 */
    private static <R> R analyze(List<Path> files, Analysis<R> analysis) throws IOException {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        DiagnosticCollector<JavaFileObject> found = new DiagnosticCollector<>();
        try (StandardJavaFileManager manager =
                compiler.getStandardFileManager(found, Locale.ROOT, StandardCharsets.UTF_8)) {
            JavacTask task = (JavacTask) compiler.getTask(
                    null, manager, found, List.of("-proc:none", "-nowarn"), null,
                    manager.getJavaFileObjectsFromPaths(files));
            task.analyze();
            List<Diagnostic<? extends JavaFileObject>> errors = new ArrayList<>();
            for (Diagnostic<? extends JavaFileObject> item : found.getDiagnostics()) {
                if (item.getKind() == Diagnostic.Kind.ERROR) errors.add(item);
            }
            return analysis.read(task, errors);
        }
    }

    /** 编译并运行一小段使用练习代码的程序，返回它的结果。 */
    private static Object run(String note, String... lines) throws Exception {
        Path dir = Files.createTempDirectory("mll-snippet-");
        try {
            List<Diagnostic<? extends JavaFileObject>> errors = compileSnippet(dir, lines);
            if (!errors.isEmpty()) {
                throw Grade.failure(note, "下面这段代码能编译：\n" + String.join("\n", lines), "编译不过：" + message(errors));
            }
            URL[] urls = {dir.toUri().toURL()};
            try (URLClassLoader loader = new URLClassLoader(urls, GradeTest.class.getClassLoader())) {
                return loader.loadClass("grade.Snippet").getMethod("run").invoke(null);
            } catch (InvocationTargetException error) {
                if (error.getCause() instanceof Exception cause) throw cause;
                throw error;
            }
        } finally {
            delete(dir);
        }
    }

    /** 这段代码应当编译不过。 */
    private static void rejected(String note, String... lines) throws Exception {
        Path dir = Files.createTempDirectory("mll-snippet-");
        try {
            if (compileSnippet(dir, lines).isEmpty()) {
                throw Grade.failure(note, "下面这段代码编译不过：\n" + String.join("\n", lines), "编译通过了");
            }
        } finally {
            delete(dir);
        }
    }

    private static List<Diagnostic<? extends JavaFileObject>> compileSnippet(Path dir, String... lines)
            throws IOException {
        String source = """
                package grade;
                import com.mll.events.*;
                import com.mll.events.RunEvent.*;
                import java.util.*;
                import java.util.function.Consumer;
                public class Snippet {
                    public static Object run() throws Exception {
                %s
                    }
                }
                """.formatted(String.join("\n", lines));
        Path file = dir.resolve("Snippet.java");
        Files.writeString(file, source);
        return compile(List.of(file), dir);
    }

    private static List<Diagnostic<? extends JavaFileObject>> compile(List<Path> files, Path out) throws IOException {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        DiagnosticCollector<JavaFileObject> found = new DiagnosticCollector<>();
        try (StandardJavaFileManager manager =
                compiler.getStandardFileManager(found, Locale.ROOT, StandardCharsets.UTF_8)) {
            String classes = Path.of("target/classes").toAbsolutePath().toString();
            List<String> options = List.of("-d", out.toString(), "-cp", classes, "-proc:none", "-nowarn");
            compiler.getTask(null, manager, found, options, null, manager.getJavaFileObjectsFromPaths(files)).call();
        }
        List<Diagnostic<? extends JavaFileObject>> errors = new ArrayList<>();
        for (Diagnostic<? extends JavaFileObject> item : found.getDiagnostics()) {
            if (item.getKind() == Diagnostic.Kind.ERROR) errors.add(item);
        }
        return errors;
    }

    private static String message(List<Diagnostic<? extends JavaFileObject>> errors) {
        return errors.get(0).getMessage(Locale.ENGLISH).lines().map(String::strip).reduce((a, b) -> a + " " + b).orElse("");
    }

    private static void delete(Path root) throws IOException {
        try (Stream<Path> paths = Files.walk(root)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }
}
