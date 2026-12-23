package com.mll.lesson;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.nio.file.NoSuchFileException;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.function.Predicate;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    private static final String GOOD = "user|12|你好\nassistant|38|每晚 600 元 | 其他 400 元\nuser|9|谢谢";

    /** 记得住关了几次、能在读到一半或关闭时出错的读取器。 */
    private static final class FakeReader extends Reader {
        private final StringReader content;
        private final IOException readFailure;
        private final IOException closeFailure;
        private int closed;

        FakeReader(String content, IOException readFailure, IOException closeFailure) {
            this.content = new StringReader(content);
            this.readFailure = readFailure;
            this.closeFailure = closeFailure;
        }

        @Override
        public int read(char[] buffer, int offset, int length) throws IOException {
            int count = content.read(buffer, offset, length);
            if (count < 0 && readFailure != null) throw readFailure;
            return count;
        }

        @Override
        public void close() throws IOException {
            closed++;
            if (closeFailure != null) throw closeFailure;
        }
    }

    /** 记下每个动作；哪个动作的 failure 不是 null，就在那个动作里抛出它。 */
    private static final class FakeStore implements SessionStore {
        final List<String> events = new ArrayList<>();
        SQLException beginFailure;
        Exception insertFailure;
        Exception commitFailure;
        SQLException rollbackFailure;

        @Override
        public void begin() throws SQLException {
            events.add("begin");
            raise(beginFailure);
        }

        @Override
        public void insert(Session session) throws SQLException {
            events.add("insert " + session.id());
            raise(insertFailure);
        }

        @Override
        public void commit() throws SQLException {
            events.add("commit");
            raise(commitFailure);
        }

        @Override
        public void rollback() throws SQLException {
            events.add("rollback");
            raise(rollbackFailure);
        }

        private static void raise(Exception failure) throws SQLException {
            if (failure instanceof SQLException e) throw e;
            if (failure instanceof RuntimeException e) throw e;
        }
    }

    // ---- 第 1 步 ----

    @Test
    @DisplayName("parseLine 解析一行消息；写错的行抛出 SESSION_CORRUPTED，消息里有行号，cause 是原来的异常")
    void parseLine() {
        Grade.equal(
                "parseLine(\"assistant|38|每晚 600 元 | 其他 400 元\", 2) 的结果不对",
                new Message("assistant", 38, "每晚 600 元 | 其他 400 元"),
                SessionReader.parseLine("assistant|38|每晚 600 元 | 其他 400 元", 2));

        AgentException shape = failure(
                "parseLine(\"user|12\", 41) 少了一段，应当抛出 AgentException",
                ErrorCode.SESSION_CORRUPTED,
                () -> SessionReader.parseLine("user|12", 41));
        lineNumber(shape, "41");

        AgentException number = failure(
                "parseLine(\"user|三十|你好\", 57) 的 token 数不是整数，应当抛出 AgentException",
                ErrorCode.SESSION_CORRUPTED,
                () -> SessionReader.parseLine("user|三十|你好", 57));
        lineNumber(number, "57");
        inChain(
                "token 数写错时，原来的 NumberFormatException 没有留在 cause 里，日志里看不到哪个字符串出了问题",
                "getCause() 能找到 NumberFormatException",
                number,
                cause -> cause instanceof NumberFormatException);
    }

    // ---- 第 2 步 ----

    @Test
    @DisplayName("load 按顺序读出全部消息；成功和失败时都会关闭读取器")
    void loadCloses() {
        FakeReader good = new FakeReader(GOOD, null, null);
        Session session = new SessionReader(id -> good).load("travel");
        Grade.check(session != null, "load 没有返回会话", "Session", "null");
        Grade.equal(
                "load 读出的会话不对",
                new Session("travel", List.of(
                        new Message("user", 12, "你好"),
                        new Message("assistant", 38, "每晚 600 元 | 其他 400 元"),
                        new Message("user", 9, "谢谢"))),
                session);
        closed("读完以后", good);

        FakeReader corrupted = new FakeReader("user|12|你好\nuser|很多|再见", null, null);
        failure(
                "第 2 行的 token 数写错了，load 应当抛出 parseLine 的那个异常",
                ErrorCode.SESSION_CORRUPTED,
                () -> new SessionReader(id -> corrupted).load("broken"));
        closed("有一行写错、抛出异常以后", corrupted);

        FakeReader broken = new FakeReader("user|12|你好\n", new IOException("磁盘读取失败"), null);
        failure(
                "读到一半磁盘出错，load 应当抛出 AgentException",
                ErrorCode.SESSION_UNAVAILABLE,
                () -> new SessionReader(id -> broken).load("travel"));
        closed("读到一半出错以后", broken);

        for (int bad : List.of(12, 27)) {
            AgentException thrown = failure(
                    "第 " + bad + " 行写错了，load 应当抛出 parseLine 的那个异常",
                    ErrorCode.SESSION_CORRUPTED,
                    () -> new SessionReader(id -> new StringReader("user|5|你好\n".repeat(bad - 1) + "user|很多|再见")).load("long"));
            Grade.check(
                    numbers(thrown.getMessage()).contains(String.valueOf(bad)),
                    "文件里写错的是第 " + bad + " 行，load 传给 parseLine 的行号不对，第一行是 1",
                    "消息里有「" + bad + "」",
                    "getMessage() 是 " + thrown.getMessage());
        }
    }

    @Test
    @DisplayName("load 找不到文件时是 SESSION_NOT_FOUND，其他读取失败是 SESSION_UNAVAILABLE，cause 都是原来的异常")
    void loadTranslates() {
        List<IOException> missing = List.of(new NoSuchFileException("a.txt"), new FileNotFoundException("a.txt"));
        for (IOException original : missing) {
            String type = original.getClass().getSimpleName();
            AgentException thrown = failure(
                    "打开文件抛出 " + type + "，说明会话不存在",
                    ErrorCode.SESSION_NOT_FOUND,
                    () -> new SessionReader(failing(original)).load("a"));
            keepsOriginal(thrown, original);
        }
        IOException denied = new IOException("连不上对象存储");
        AgentException thrown = failure(
                "打开文件时连不上存储，不是会话不存在",
                ErrorCode.SESSION_UNAVAILABLE,
                () -> new SessionReader(failing(denied)).load("a"));
        keepsOriginal(thrown, denied);
        IOException reading = new IOException("读到一半断开");
        AgentException broken = failure(
                "读到一半断开，不能当成读完了",
                ErrorCode.SESSION_UNAVAILABLE,
                () -> new SessionReader(id -> new FakeReader(GOOD, reading, null)).load("a"));
        keepsOriginal(broken, reading);
    }

    @Test
    @DisplayName("load 处理到一半出错、关闭时又出错，抛出的是前一个错误，后一个在 getSuppressed 里")
    void loadKeepsBothFailures() {
        IOException reading = new IOException("读到一半断开");
        IOException closing = new IOException("关闭失败");
        AgentException first = failure(
                "读取和关闭都失败时，应当抛出读取的那个错误",
                ErrorCode.SESSION_UNAVAILABLE,
                () -> new SessionReader(id -> new FakeReader(GOOD, reading, closing)).load("a"));
        keepsOriginal(first, reading);
        suppressed(first, closing);

        IOException closingLater = new IOException("关闭又失败");
        AgentException second = failure(
                "有一行写错、关闭又失败时，应当抛出写错那一行的错误",
                ErrorCode.SESSION_CORRUPTED,
                () -> new SessionReader(id -> new FakeReader("user|很多|再见", null, closingLater)).load("a"));
        suppressed(second, closingLater);
    }

    // ---- 第 3 步 ----

    @Test
    @DisplayName("importSession 依次执行 begin、insert、commit，返回消息条数，提交以后不再回滚")
    void importCommits() {
        FakeStore store = new FakeStore();
        int count = importer(GOOD, store).importSession("travel");
        Grade.equal("导入成功时，数据库收到的动作不对", List.of("begin", "insert travel", "commit"), store.events);
        Grade.equal("importSession 返回的消息条数不对", 3, count);
    }

    @Test
    @DisplayName("importSession 写入或提交失败时回滚一次；数据库的错误变成 STORE_UNAVAILABLE，cause 是原来的异常")
    void importRollsBack() {
        FakeStore insert = new FakeStore();
        insert.insertFailure = new SQLException("连接断开");
        AgentException first = failure(
                "写入时数据库断开，importSession 应当抛出 AgentException",
                ErrorCode.STORE_UNAVAILABLE,
                () -> importer(GOOD, insert).importSession("travel"));
        keepsOriginal(first, insert.insertFailure);
        Grade.equal("写入失败后，数据库收到的动作不对", List.of("begin", "insert travel", "rollback"), insert.events);

        FakeStore commit = new FakeStore();
        commit.commitFailure = new SQLException("提交超时");
        AgentException second = failure(
                "提交失败时，importSession 应当抛出 AgentException",
                ErrorCode.STORE_UNAVAILABLE,
                () -> importer(GOOD, commit).importSession("travel"));
        keepsOriginal(second, commit.commitFailure);
        Grade.equal(
                "提交失败后，数据库收到的动作不对", List.of("begin", "insert travel", "commit", "rollback"), commit.events);

        FakeStore begin = new FakeStore();
        begin.beginFailure = new SQLException("连接数用完了");
        AgentException third = failure(
                "开始写入失败时，importSession 应当抛出 AgentException",
                ErrorCode.STORE_UNAVAILABLE,
                () -> importer(GOOD, begin).importSession("travel"));
        keepsOriginal(third, begin.beginFailure);
        Grade.check(
                !begin.events.contains("insert travel"), "begin 失败了，说明写入没有开始，却还在往下写", "没有 insert", begin.events);

        FakeStore insertBug = new FakeStore();
        insertBug.insertFailure = new IllegalStateException("驱动的 bug");
        letsBugsThrough("写入", insertBug, insertBug.insertFailure);
        Grade.equal(
                "写入时抛出的不是 SQLException 而是运行时异常，也要回滚",
                List.of("begin", "insert travel", "rollback"),
                insertBug.events);
        FakeStore commitBug = new FakeStore();
        commitBug.commitFailure = new IllegalStateException("驱动的 bug");
        letsBugsThrough("提交", commitBug, commitBug.commitFailure);

        FakeStore twice = new FakeStore();
        ImportBatch batch = new ImportBatch(twice);
        batch.close();
        batch.close();
        long rollbacks = twice.events.stream().filter("rollback"::equals).count();
        Grade.check(rollbacks <= 1, "没有提交就关闭了两次，回滚也执行了两次", "只回滚一次", twice.events);

        FakeStore untouched = new FakeStore();
        failure(
                "会话文件写错了，importSession 应当把 load 的异常抛出来",
                ErrorCode.SESSION_CORRUPTED,
                () -> importer("user|很多|再见", untouched).importSession("broken"));
        long begun = untouched.events.stream().filter("begin"::equals).count();
        long undone = untouched.events.stream().filter("rollback"::equals).count();
        Grade.check(
                begun == undone && !untouched.events.contains("commit"),
                "会话没有读出来，却在数据库里留下了没有结束的写入",
                "没有开始写入，或开始后又回滚了",
                untouched.events);
    }

    @Test
    @DisplayName("importSession 回滚也失败时，抛出的仍是写入的错误，回滚的错误在 getSuppressed 里")
    void rollbackFailureDoesNotHideTheFirst() {
        FakeStore store = new FakeStore();
        store.insertFailure = new SQLException("语句超时");
        store.rollbackFailure = new SQLException("连接已经断开");
        AgentException thrown = failure(
                "写入失败、回滚又失败，importSession 应当抛出 AgentException",
                ErrorCode.STORE_UNAVAILABLE,
                () -> importer(GOOD, store).importSession("travel"));
        Grade.check(
                chain(thrown).contains(store.insertFailure),
                chain(thrown).contains(store.rollbackFailure)
                        ? "抛出来的是回滚的错误，写入为什么失败已经查不到了"
                        : "抛出来的是写入的错误，但没有带上原来的 SQLException，看不到为什么失败",
                "cause 是写入时的 SQLException: 语句超时",
                describe(thrown));
        suppressed(thrown, store.rollbackFailure);
    }

    // ---- 第 4 步 ----

    @Test
    @DisplayName("importAll 一个会话失败不影响其余；程序自己的 bug 照样抛出，不记成导入失败")
    void importAllContinues() {
        SessionSource source = id -> switch (id) {
            case "gone" -> throw new NoSuchFileException(id);
            case "bad" -> new StringReader("user|很多|再见");
            case "bug" -> throw new IllegalStateException("代码写错了");
            default -> new StringReader(GOOD);
        };
        Importer importer = new Importer(new SessionReader(source), new FakeStore());
        List<ImportResult> results = importer.importAll(List.of("a", "gone", "bad", "b"));
        Grade.check(results != null, "importAll 没有返回结果", "4 个 ImportResult", "null");
        Grade.equal(
                "每个会话都要有一个结果，顺序和传入的一样",
                List.of("a", "gone", "bad", "b"),
                results.stream().map(ImportResult::id).toList());
        Grade.equal(
                "成功的会话要有消息条数、没有错误，失败的会话要有错误码",
                List.of("a 3 条", "gone session_not_found", "bad session_corrupted", "b 3 条"),
                results.stream()
                        .map(item -> item.id() + " "
                                + (item.error() == null ? item.messages() + " 条" : item.error().code()))
                        .toList());

        try {
            List<ImportResult> hidden = importer.importAll(List.of("bug"));
            throw Grade.failure(
                    "IllegalStateException 说明代码有 bug，importAll 却把它当成了导入失败，没有人会发现",
                    "只处理 AgentException，其他异常继续往外抛",
                    "正常返回了 " + hidden);
        } catch (IllegalStateException expected) {
            // 这正是要的结果
        }
    }

    @Test
    @DisplayName("toBody 能找到包在别的异常里的 AgentException；没料到的异常返回 500，不带内部信息")
    void toBody() {
        AgentException known =
                new AgentException(ErrorCode.SESSION_UNAVAILABLE, "读取会话 travel 失败", new IOException("10.0.0.8 超时"));
        ErrorBody want = new ErrorBody(503, "session_unavailable", "读取会话 travel 失败", true);
        Grade.equal("AgentException 的错误响应不对", want, ErrorResponses.toBody(known));
        for (ErrorCode code : List.of(ErrorCode.SESSION_NOT_FOUND, ErrorCode.SESSION_CORRUPTED, ErrorCode.STORE_UNAVAILABLE)) {
            String message = "会话 " + code.ordinal() + " 出错了";
            Grade.equal(
                    code + " 的错误响应不对，状态码和能不能重试要从错误码里取",
                    new ErrorBody(code.status(), code.name().toLowerCase(Locale.ROOT), message, code.retryable()),
                    ErrorResponses.toBody(new AgentException(code, message)));
        }
        Grade.equal(
                "AgentException 被异步任务包了两层，也要能找到",
                want,
                ErrorResponses.toBody(new CompletionException(new ExecutionException(known))));

        String secret = "password authentication failed for user agent at 10.0.0.8";
        ErrorBody unknown = ErrorResponses.toBody(new IllegalStateException(secret, new SQLException("connect to 10.0.0.8:5432 refused")));
        Grade.check(unknown != null, "没料到的异常也要有错误响应", "status=500", "null");
        Grade.equal("没料到的异常，状态码不对", 500, unknown.status());
        Grade.equal("没料到的异常，错误码不对", "internal_error", unknown.code());
        Grade.check(
                unknown.message() != null && !unknown.message().isBlank() && !unknown.message().contains("10.0.0.8"),
                "把异常原文给了调用方，里面有数据库地址和账号",
                "一句固定的说明，如「服务内部错误」",
                unknown.message());
        Grade.check(
                !unknown.message().matches("(?s).*(?:IllegalState|SQLException|java\\.).*"),
                "把异常的类名给了调用方，看得出里面用了什么",
                "一句固定的说明，如「服务内部错误」",
                unknown.message());
    }

    // ---- 检查用的工具 ----

    private static void letsBugsThrough(String action, FakeStore store, Exception bug) {
        RuntimeException escaped = Grade.throwsException(
                RuntimeException.class,
                action + "时驱动抛出 IllegalStateException，说明代码有 bug，importSession 应当让它继续往外走",
                () -> importer(GOOD, store).importSession("travel"));
        Grade.check(
                escaped == bug,
                action + "时把代码的 bug 也当成了数据库的错误：只捕获 SQLException，其他异常不要翻译",
                "抛出的就是 " + summary(bug),
                describe(escaped));
    }

    private static SessionSource failing(IOException failure) {
        return id -> {
            throw failure;
        };
    }

    private static Importer importer(String content, SessionStore store) {
        return new Importer(new SessionReader(id -> new StringReader(content)), store);
    }

    /** 应当抛出错误码为 code 的 AgentException。 */
    private static AgentException failure(String note, ErrorCode code, Grade.Action call) {
        AgentException thrown = Grade.throwsException(AgentException.class, note, call);
        Grade.check(thrown.code() == code, note + "，错误码是 " + code, code, describe(thrown));
        return thrown;
    }

    private static void lineNumber(AgentException thrown, String number) {
        Grade.check(
                numbers(thrown.getMessage()).contains(number),
                "异常的消息里没有行号，几千行的文件不知道去看哪一行",
                "消息里有「" + number + "」",
                "getMessage() 是 " + thrown.getMessage());
    }

    /** 文字里出现的每个整数。 */
    private static List<String> numbers(String text) {
        return text == null ? List.of() : Pattern.compile("\\d+").matcher(text).results().map(MatchResult::group).toList();
    }

    private static void closed(String when, FakeReader reader) {
        Grade.check(reader.closed > 0, when + "，读取器没有关闭，文件句柄会一直占着", "调用过 close()", "一次也没有调用");
    }

    private static void keepsOriginal(AgentException thrown, Throwable original) {
        inChain(
                "原来的异常没有留在 cause 里，日志里看不到根本原因",
                "getCause() 能找到 " + summary(original),
                thrown,
                cause -> cause == original);
    }

    private static void inChain(String note, String expected, Throwable thrown, Predicate<Throwable> wanted) {
        Grade.check(chain(thrown).stream().anyMatch(wanted), note, expected, describe(thrown));
    }

    /** 关闭、回滚的异常可能被翻译过，挂在链上任何一层都算。 */
    private static void suppressed(Throwable thrown, Throwable later) {
        boolean found = chain(thrown).stream()
                .flatMap(link -> List.of(link.getSuppressed()).stream())
                .anyMatch(item -> chain(item).contains(later));
        Grade.check(
                found, "后面发生的那个错误丢了", "getSuppressed() 能找到 " + summary(later), describe(thrown));
    }

    /** 从外到里：异常自己、它的 cause、cause 的 cause…… */
    private static Set<Throwable> chain(Throwable thrown) {
        Set<Throwable> links = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable link = thrown; link != null && links.add(link); ) link = link.getCause();
        return links;
    }

    /** 从外到里逐层写：先说 cause，再说 getSuppressed，免得看不出后者挂在哪一个异常上。 */
    private static String describe(Throwable thrown) {
        Throwable cause = thrown.getCause();
        boolean last = cause == null || cause == thrown;
        StringBuilder text = new StringBuilder(summary(thrown)).append(last ? "（没有 cause）" : "\n  cause：" + describe(cause));
        for (Throwable later : thrown.getSuppressed()) {
            text.append("\n  ").append(thrown.getClass().getSimpleName()).append(" 的 getSuppressed()：").append(summary(later));
        }
        return text.toString();
    }

    private static String summary(Throwable thrown) {
        String code = thrown instanceof AgentException known ? "[" + known.code() + "]" : "";
        return thrown.getClass().getSimpleName() + code + ": " + thrown.getMessage();
    }
}
