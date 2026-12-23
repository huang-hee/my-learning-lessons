package mll.lessonkit;

/** 带三段式说明的断言失败：发生了什么、期望、实际。 */
public final class GradeFailure extends AssertionError {
    private static final long serialVersionUID = 1L;

    private final String note;
    private final String expected;
    private final String actual;
    private final transient MavenRun maven;

    /** 用例自己启动的 Maven 构建，适配器按输出写说明。 */
    record MavenRun(String dir, String shown, String output) {}

    GradeFailure(String note, String expected, String actual) {
        this(note, expected, actual, null);
    }

    GradeFailure(String note, String expected, String actual, MavenRun maven) {
        super(note + "\n期望：" + expected + "\n实际：" + actual);
        this.note = note;
        this.expected = expected;
        this.actual = actual;
        this.maven = maven;
    }

    MavenRun maven() {
        return maven;
    }

    public String note() {
        return note;
    }

    public String expected() {
        return expected;
    }

    public String actual() {
        return actual;
    }
}
