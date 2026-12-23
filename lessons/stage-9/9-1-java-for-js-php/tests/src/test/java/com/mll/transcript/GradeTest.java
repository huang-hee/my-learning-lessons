package com.mll.transcript;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("slug 转成小写，连续的空白和标点合并成一个连字符，首尾不留连字符")
    void slug() {
        Grade.equal("slug(\"Travel Policy\") 的结果不对", "travel-policy", TextTools.slug("Travel Policy"));
        Grade.equal(
                "连续的空白和标点没有合并成一个连字符", "java-9-1", TextTools.slug("  Java / 9.1 !! "));
        Grade.equal("汉字应当保留", "差旅标准-2026", TextTools.slug("差旅标准（2026）"));
        Grade.equal("slug(null) 应当返回空字符串", "", TextTools.slug(null));
        Locale before = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr"));
            Grade.equal("系统语言是土耳其语时，转小写的结果变了", "title", TextTools.slug("TITLE"));
        } finally {
            Locale.setDefault(before);
        }
    }

    @Test
    @DisplayName("preview 压成一行，超过长度时截断并加省略号，不会把 emoji 切成两半")
    void preview() {
        Grade.equal("没有超过长度时应当原样返回", "你好", TextTools.preview("你好", 2));
        Grade.equal("超过长度时没有截断并加上省略号", "差旅标…", TextTools.preview("差旅标准", 3));
        Grade.equal("换行和连续的空白没有压成一个空格", "第一行 第二行", TextTools.preview(" 第一行\n\n  第二行 ", 20));
        Grade.equal(
                "两个全角空格没有压成一个普通空格：Java 的 \\s 默认只认 ASCII 空白，正则前面加 (?U) 才和 JS 一样",
                "差旅 标准",
                TextTools.preview("差旅\u3000\u3000标准", 20));
        Grade.equal("3 个字符里有一个 emoji，没有超过长度", "好的👍", TextTools.preview("好的👍", 3));
        Grade.equal("在 emoji 前后截断时结果不对", "👍👍…", TextTools.preview("👍👍👍", 2));
        Grade.equal("preview(null, 3) 应当返回空字符串", "", TextTools.preview(null, 3));
    }

    @Test
    @DisplayName("Money 相加得到新对象，原来的两个金额不变")
    void plusReturnsNewMoney() {
        Money a = new Money(250);
        Money b = new Money(75);
        Money sum = a.plus(b);
        Grade.check(sum != null, "plus 返回了 null", "一个新的 Money", null);
        Grade.equal("250 分加 75 分的结果不对", 325L, sum.cents());
        Grade.equal("相加之后，左边的金额变了", 250L, a.cents());
        Grade.equal("相加之后，右边的金额变了", 75L, b.cents());
        Grade.equal("Money.ZERO 应当是 0 分", 0L, Money.ZERO.cents());
    }

    @Test
    @DisplayName("Money 拒绝负数，相加超出 long 的范围时抛出异常")
    void moneyRejectsBadAmounts() {
        Grade.throwsException(IllegalArgumentException.class, "new Money(-1) 应当被拒绝", () -> new Money(-1));
        Grade.throwsException(
                ArithmeticException.class,
                "相加超出 long 的范围时，应当说明是溢出",
                () -> new Money(Long.MAX_VALUE).plus(new Money(1)));
    }

    @Test
    @DisplayName("金额相同的两个 Money 相等，放进 HashSet 只留一个")
    void moneyEquality() {
        Money a = new Money(325);
        Money b = new Money(325);
        Grade.check(a.equals(b), "两个 325 分的 Money 应当相等", "equals 返回 true", "equals 返回 false");
        Grade.check(!a.equals(new Money(326)), "325 分和 326 分不应当相等", "equals 返回 false", "equals 返回 true");
        Grade.check(!a.equals(null), "和 null 比较应当是 false", "equals 返回 false", "equals 返回 true");
        Grade.check(!a.equals("3.25 元"), "和字符串比较应当是 false", "equals 返回 false", "equals 返回 true");
        Object asObject = b;
        Grade.check(
                a.equals(asObject),
                "变量声明为 Object 时，equals 返回了 false：参数写成 equals(Money) 不会覆盖原来的方法，要写 equals(Object)，加上 @Override",
                "equals 返回 true",
                "equals 返回 false");
        Set<Money> amounts = new HashSet<>(Arrays.asList(a, b, new Money(1)));
        Grade.equal("放进 HashSet 的 325、325、1 应当剩下 2 个，看看 hashCode 是不是一起写了", 2, amounts.size());
    }

    @Test
    @DisplayName("Role.parse 忽略大小写和两边空白，认不出时返回空的 Optional")
    void parseRole() {
        Grade.equal("Role.parse(\"user\") 的结果不对", Optional.of(Role.USER), Role.parse("user"));
        Grade.equal("Role.parse(\" Assistant \") 的结果不对", Optional.of(Role.ASSISTANT), Role.parse(" Assistant "));
        Grade.equal("Role.parse(\"TOOL\") 的结果不对", Optional.of(Role.TOOL), Role.parse("TOOL"));
        Grade.equal("认不出的角色应当返回空的 Optional", Optional.empty(), Role.parse("bot"));
        Grade.equal("Role.parse(null) 应当返回空的 Optional", Optional.empty(), Role.parse(null));
    }

    @Test
    @DisplayName("Message 拒绝 null 的角色和内容，没给费用时按 0 计算")
    void messageConstructor() {
        rejects("role 是 null 时应当拒绝", () -> new Message(1L, null, "你好", Money.ZERO));
        rejects("content 是 null 时应当拒绝", () -> new Message(1L, Role.USER, null, Money.ZERO));
        Message free = new Message(1L, Role.USER, "你好", null);
        Grade.equal("没给费用时，cost() 应当是 0 分", Money.ZERO, free.cost());
        Message paid = new Message(null, Role.USER, "你好", new Money(12));
        Grade.equal("给了费用时，cost() 应当是给的那个", new Money(12), paid.cost());
        Grade.equal("content() 应当是传入的内容", "你好", paid.content());
    }

    @Test
    @DisplayName("count 数出同一个会话的消息，编号很大或是 null 时也数得对")
    void count() {
        Grade.equal("会话 7 有 2 条消息", 2, Transcript.count(conversation(7L), 7L));
        Grade.equal("会话 1001 有 2 条消息", 2, Transcript.count(conversation(1001L), Long.valueOf("1001")));
        Grade.equal("没有编号的草稿有 1 条", 1, Transcript.count(conversation(1001L), null));
        Grade.equal("没有这个会话时应当是 0 条", 0, Transcript.count(conversation(1001L), 5L));
        long big = (1L << 32) + 7;
        Grade.equal("编号 " + big + " 和 7 是两个会话：转成 int 再比较，高位会丢掉", 0, Transcript.count(conversation(big), 7L));
    }

    @Test
    @DisplayName("render 每条消息一行，跳过系统消息，长内容截断，最后一行是总费用")
    void render() {
        Message[] messages = {
            new Message(1L, Role.SYSTEM, "你是差旅助手", new Money(200)),
            new Message(1L, Role.USER, "酒店每晚\n能报多少？", null),
            new Message(1L, Role.ASSISTANT, "一线城市每晚上限六百元，超出部分需要部门负责人审批", new Money(3)),
            new Message(1L, Role.TOOL, "已保存", new Money(2)),
        };
        String expected = "用户：酒店每晚 能报多少？\n助手：一线城市每晚上限六百元，超出部分需要部门…\n工具：已保存\n费用：2.05 元";
        Grade.equal("输出的内容不对", expected, Transcript.render(messages));
        Grade.equal("没有消息时只有费用一行", "费用：0.00 元", Transcript.render(new Message[0]));
    }

    private static void rejects(String note, Runnable create) {
        try {
            create.run();
        } catch (NullPointerException | IllegalArgumentException expected) {
            return;
        }
        throw Grade.failure(note, "抛出 NullPointerException 或 IllegalArgumentException", "没有抛出异常，Message 创建成功了");
    }

    private static Message[] conversation(long id) {
        return new Message[] {
            new Message(id, Role.USER, "你好", Money.ZERO),
            new Message(null, Role.USER, "草稿", Money.ZERO),
            new Message(id + 1, Role.USER, "别的会话", Money.ZERO),
            new Message(id, Role.ASSISTANT, "你好，请说", Money.ZERO),
        };
    }
}
