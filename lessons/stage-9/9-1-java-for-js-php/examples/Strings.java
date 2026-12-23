import java.util.Locale;

class Strings {
    public static void main(String[] args) {
        // region compare
        System.out.println("① 比较");
        String a = "报销";
        String b = "报销";
        String c = new String("报销");
        String d = "报" + args.length;
        System.out.println("a == b：" + (a == b));
        System.out.println("a == c：" + (a == c));
        System.out.println("a.equals(c)：" + a.equals(c));
        System.out.println("\"报0\" == d：" + ("报0" == d)
                + "，equals：" + "报0".equals(d));
        // endregion compare

        // region immutable
        System.out.println("② 不可变");
        String title = "  差旅标准  ";
        title.strip();
        System.out.println("[" + title + "]");
        title = title.strip();
        System.out.println("[" + title + "]");
        // endregion immutable

        // region length
        System.out.println("③ 长度");
        String emoji = "好的👍";
        System.out.println("length() = " + emoji.length());
        System.out.println("codePointCount = "
                + emoji.codePointCount(0, emoji.length()));
        System.out.println("substring(0, 3) = " + emoji.substring(0, 3));
        // endregion length

        // region block
        System.out.println("④ 文本块");
        String json = """
                {
                  "role": "user",
                  "content": "%s"
                }""";
        System.out.println(json.formatted("你好"));
        // endregion block

        // region builder
        System.out.println("⑤ StringBuilder");
        StringBuilder out = new StringBuilder();
        for (int i = 1; i <= 3; i++) {
            out.append("第 ").append(i).append(" 条\n");
        }
        out.setLength(out.length() - 1);
        System.out.println(out);
        // endregion builder

        // region locale
        System.out.println("⑥ 大小写跟着系统语言走");
        Locale.setDefault(Locale.of("tr"));
        System.out.println("toLowerCase()：" + "TITLE".toLowerCase());
        System.out.println("toLowerCase(Locale.ROOT)："
                + "TITLE".toLowerCase(Locale.ROOT));
        // endregion locale
    }
}
