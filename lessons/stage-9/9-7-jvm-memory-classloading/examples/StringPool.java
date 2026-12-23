/** 常量池里的字符串，和运行时拼出来的字符串。 */
public class StringPool {
    static final String PART = "to";

    public static void main(String[] args) {
        // region literals
        String a = "tool";
        String b = "to" + "ol";
        String c = PART + "ol";
        String suffix = "ol";
        String d = "to" + suffix;
        String e = new String("tool");
        System.out.println("两段字面量相加：" + (a == b));
        System.out.println("加上 static final 常量：" + (a == c));
        System.out.println("加上普通变量：" + (a == d));
        System.out.println("new String：" + (a == e));
        // endregion literals
        // region intern
        System.out.println("intern 之后：" + (a == d.intern()) + " " + (a == e.intern()));
        // endregion intern
    }
}
