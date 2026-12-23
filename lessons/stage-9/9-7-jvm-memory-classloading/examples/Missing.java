/** 找不到类的两种报错。先正常运行一次，再删掉 MissingHelper.class 运行第二次。 */
public class Missing {
    public static void main(String[] args) {
        // region by-name
        try {
            Class.forName("com.mll.tools.Weather");
        } catch (ClassNotFoundException error) {
            System.out.println("按名字找：" + error);
        }
        // endregion by-name
        // region compiled
        try {
            System.out.println(MissingHelper.hello());
        } catch (NoClassDefFoundError error) {
            System.out.println("编译时在、运行时不在：" + error);
            System.out.println("  原因：" + error.getCause());
        }
        // endregion compiled
    }
}

class MissingHelper {
    static String hello() {
        return "MissingHelper 在";
    }
}
