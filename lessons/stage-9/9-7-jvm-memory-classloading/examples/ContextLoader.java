import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;

/** 库在上层加载器里，配置文件在插件目录里：库要怎么找到它。 */
public class ContextLoader {
    // region library
    /** 假装这是一个公共库：它自己由 app 加载器加载。 */
    static class Library {
        static String viaOwnLoader() {
            return found(Library.class.getClassLoader());
        }

        static String viaContextLoader() {
            return found(Thread.currentThread().getContextClassLoader());
        }

        private static String found(ClassLoader loader) {
            URL file = loader.getResource("plugin.properties");
            return loader.getName() + (file == null ? " 里没有" : " 里找到了");
        }
    }
    // endregion library

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("plugin");
        Files.writeString(dir.resolve("plugin.properties"), "city=上海");
        // region switch
        URL[] places = {dir.toUri().toURL()};
        var plugin = new URLClassLoader("插件", places, Library.class.getClassLoader());
        Thread thread = Thread.currentThread();
        ClassLoader before = thread.getContextClassLoader();
        System.out.println("默认的上下文类加载器：" + before.getName());
        thread.setContextClassLoader(plugin);
        try {
            System.out.println("库用自己的加载器：" + Library.viaOwnLoader());
            System.out.println("库用上下文类加载器：" + Library.viaContextLoader());
        } finally {
            thread.setContextClassLoader(before);
        }
        // endregion switch
        Files.delete(dir.resolve("plugin.properties"));
        Files.delete(dir);
    }
}
