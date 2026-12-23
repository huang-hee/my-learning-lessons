package com.mll.grade;

import com.mll.lesson.MiniContainer;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeContainerTest {
    /** 按先后记下创建了哪些组件。 */
    private static final List<String> CREATED = new ArrayList<>();

    public interface Store {
        String load();
    }

    public static class FileStore implements Store {
        public FileStore() {
            CREATED.add("FileStore");
        }

        @Override
        public String load() {
            return "笔记";
        }
    }

    public static class MemoryStore implements Store {
        @Override
        public String load() {
            return "内存";
        }
    }

    public static class Search {
        public final Store store;

        public Search(Store store) {
            CREATED.add("Search");
            this.store = store;
        }
    }

    public static class Mail {
        public final Store store;

        public Mail(Store store) {
            CREATED.add("Mail");
            this.store = store;
        }
    }

    public static class Runner {
        public final Search search;
        public final Mail mail;

        public Runner(Search search, Mail mail) {
            CREATED.add("Runner");
            this.search = search;
            this.mail = mail;
        }
    }

    public static class Entry {
        public Entry(Planner planner) {}
    }

    public static class Planner {
        public Planner(Executor executor) {}
    }

    public static class Executor {
        public Executor(Reporter reporter) {}
    }

    public static class Reporter {
        public Reporter(Planner planner) {}
    }

    @BeforeEach
    void clear() {
        CREATED.clear();
    }

    @Test
    @DisplayName("MiniContainer 按构造器的参数递归创建依赖，每个组件只创建一个实例")
    void createsRecursively() {
        // Runner 登记在最前面，它的依赖都在后面
        MiniContainer container =
                new MiniContainer(List.of(Runner.class, Search.class, Mail.class, FileStore.class));
        Runner runner =
                Grade.doesNotThrow(
                        "Runner 要 Search 和 Mail，这两个都要 FileStore，get(Runner) 时抛出了异常",
                        () -> container.get(Runner.class));
        Grade.check(runner != null, "get(Runner) 应当返回装配好的对象", "一个 Runner", "null");
        Grade.check(
                runner.search != null && runner.mail != null && runner.search.store != null,
                "Runner 的依赖没有传进构造器",
                "search、mail 都有值",
                "search=" + runner.search + "，mail=" + runner.mail);
        Grade.check(
                runner.search.store == runner.mail.store,
                "Search 和 Mail 都依赖 FileStore，拿到的应当是同一个实例",
                "同一个",
                "两个不同的实例");
        Grade.check(container.get(Runner.class) == runner, "第二次 get(Runner)", "还是上次那个实例", "又创建了一个");
        Grade.check(
                container.get(Search.class) == runner.search,
                "直接 get(Search)",
                "就是注入给 Runner 的那一个",
                "另一个实例");
        Grade.equal(
                "每个组件应当只创建一次，创建过的组件不对",
                List.of("FileStore", "Mail", "Runner", "Search"),
                CREATED.stream().sorted().toList());
    }

    @Test
    @DisplayName("MiniContainer 按接口也能找到组件，一个都没有或不止一个时报错，写明是哪个类型")
    void resolvesByInterface() {
        MiniContainer one = new MiniContainer(List.of(Search.class, FileStore.class));
        Store store = Grade.doesNotThrow("FileStore 实现了 Store，get(Store) 时抛出了异常", () -> one.get(Store.class));
        Grade.check(store instanceof FileStore, "get(Store) 应当找到它的实现", "FileStore 的实例", String.valueOf(store));

        MiniContainer none = new MiniContainer(List.of(Search.class));
        Exception missing =
                Grade.throwsException(
                        Exception.class, "Search 要一个 Store，容器里一个都没有", () -> none.get(Search.class));
        mentions("Search 要一个 Store，容器里一个都没有", missing, "Store");

        MiniContainer two = new MiniContainer(List.of(Search.class, FileStore.class, MemoryStore.class));
        Exception ambiguous =
                Grade.throwsException(
                        Exception.class,
                        "FileStore 和 MemoryStore 都实现了 Store，Search 要一个 Store，不能随便挑一个",
                        () -> two.get(Search.class));
        mentions("Store 有两个实现", ambiguous, "FileStore", "MemoryStore");
        Grade.doesNotThrow("Store 有两个实现，直接 get(MemoryStore) 并没有歧义", () -> two.get(MemoryStore.class));
    }

    @Test
    @DisplayName("MiniContainer 遇到循环依赖时报出完整的路径，而不是栈溢出")
    void reportsCycle() {
        MiniContainer container =
                new MiniContainer(
                        List.of(Entry.class, Planner.class, Executor.class, Reporter.class, Mail.class, FileStore.class));
        Pattern inOrder = Pattern.compile("Planner.*Executor.*Reporter.*Planner", Pattern.DOTALL);
        String note = "Planner 要 Executor，Executor 要 Reporter，Reporter 又要 Planner";
        Exception cycle;
        try {
            cycle = Grade.throwsException(Exception.class, note, () -> container.get(Entry.class));
        } catch (StackOverflowError e) {
            throw Grade.failure(note + "，get(Entry) 一直递归下去", "抛出异常，写出循环的路径", "栈溢出 StackOverflowError");
        }
        String message = allMessages(cycle);
        Grade.check(
                inOrder.matcher(message).find(),
                note + "，异常说明里应当按顺序写出这一圈",
                "依次出现 Planner、Executor、Reporter、Planner",
                message);
        Mail mail =
                Grade.doesNotThrow(
                        "上一次因为循环依赖失败之后，再取没有循环的 Mail", () -> container.get(Mail.class));
        Grade.check(mail != null && mail.store != null, "再取没有循环的 Mail", "装配好的 Mail", String.valueOf(mail));
        Exception again =
                Grade.throwsException(Exception.class, "再取一次 Entry，循环还在", () -> container.get(Entry.class));
        Grade.check(
                inOrder.matcher(allMessages(again)).find(),
                "再取一次 Entry，循环还在，应当报出和第一次一样的路径",
                "依次出现 Planner、Executor、Reporter、Planner",
                allMessages(again));
    }

    @Test
    @DisplayName("MiniContainer 的后处理器可以把组件换成代理，注入到别处的也是代理")
    void postProcessorsReplace() {
        MiniContainer container =
                new MiniContainer(List.of(Runner.class, Search.class, Mail.class, FileStore.class));
        List<String> processed = new ArrayList<>();
        container.addPostProcessor(
                created -> {
                    processed.add(created.getClass().getSimpleName());
                    if (!(created instanceof Store store)) return created;
                    return wrap(store, "一层");
                });
        container.addPostProcessor(created -> created instanceof Store store ? wrap(store, "两层") : created);
        Runner runner = container.get(Runner.class);
        Grade.check(runner != null && runner.search != null, "加了后处理器之后 get(Runner)", "装配好的 Runner", String.valueOf(runner));
        Grade.equal(
                "两个后处理器依次给 Store 套了一层代理，Search 里拿到的 Store 不对",
                "两层(一层(笔记))",
                runner.search.store.load());
        Grade.check(
                container.get(Store.class) == runner.mail.store,
                "直接 get(Store) 和注入给 Mail 的应当是同一个代理",
                "同一个",
                "不是同一个");
        Grade.equal(
                "每个组件创建之后应当交给后处理器一次，经过第一个后处理器的组件不对",
                List.of("FileStore", "Mail", "Runner", "Search"),
                processed.stream().sorted().toList());
    }

    private static Store wrap(Store target, String label) {
        return (Store)
                Proxy.newProxyInstance(
                        Store.class.getClassLoader(),
                        new Class<?>[] {Store.class},
                        (proxy, method, args) -> {
                            Object result = method.invoke(target, args);
                            return method.getName().equals("load") ? label + "(" + result + ")" : result;
                        });
    }

    private static void mentions(String note, Exception thrown, String... names) {
        String message = allMessages(thrown);
        for (String name : names) {
            Grade.check(message.contains(name), note + "，异常说明里应当写出 " + name, "包含 " + name, message);
        }
    }

    private static String allMessages(Throwable thrown) {
        StringBuilder text = new StringBuilder();
        for (Throwable at = thrown; at != null; at = at.getCause()) text.append(at.getMessage()).append('\n');
        return text.toString().strip();
    }
}
