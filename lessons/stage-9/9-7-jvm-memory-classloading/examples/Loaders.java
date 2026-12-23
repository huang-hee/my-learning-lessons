/** 从一个类出发，顺着父加载器往上走。 */
public class Loaders {
    public static void main(String[] args) throws Exception {
        // region chain
        ClassLoader loader = Loaders.class.getClassLoader();
        while (loader != null) {
            System.out.println(loader.getName() + "　" + loader.getClass().getName());
            loader = loader.getParent();
        }
        System.out.println("再往上是 null，代表启动类加载器");
        // endregion chain
        // region owners
        System.out.println("String：" + String.class.getClassLoader());
        Class<?> connection = Class.forName("java.sql.Connection");
        System.out.println("java.sql.Connection：" + connection.getClassLoader().getName());
        System.out.println("Loaders：" + Loaders.class.getClassLoader().getName());
        // endregion owners
    }
}
