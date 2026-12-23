/** 类什么时候初始化：每个类在初始化时打印自己的名字。 */
public class InitOrder {
    // region classes
    static class Base {
        static {
            System.out.println("    初始化 Base");
        }
    }

    static class Config extends Base {
        static final int LIMIT = 100;
        static final Integer BOXED = 100;
        static int count = 0;

        static {
            System.out.println("    初始化 Config");
        }

        static void touch() {}
    }
    // endregion classes

    public static void main(String[] args) throws Exception {
        // region passive
        System.out.println("声明变量");
        Config config = null;
        System.out.println("创建数组");
        Config[] many = new Config[3];
        System.out.println("读编译期常量 " + Config.LIMIT);
        System.out.println("写类名.class " + Config.class.getSimpleName());
        System.out.println("只加载，不初始化");
        Class.forName("InitOrder$Config", false, InitOrder.class.getClassLoader());
        // endregion passive
        // region active
        System.out.println("读装箱的常量");
        System.out.println("    " + Config.BOXED);
        System.out.println("第二次用到");
        Config.touch();
        // endregion active
        if (config == null && many.length == 3) System.out.println("结束");
    }
}
