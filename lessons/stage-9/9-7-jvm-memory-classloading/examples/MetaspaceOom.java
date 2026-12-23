import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** 把同一个类用新的类加载器反复加载，直到元空间放不下。用 -XX:MaxMetaspaceSize=16m 运行。 */
public class MetaspaceOom {
    // region payload
    static class Payload {}

    static class OneShotLoader extends ClassLoader {
        Class<?> define(byte[] bytes) {
            return defineClass("MetaspaceOom$Payload", bytes, 0, bytes.length);
        }
    }
    // endregion payload

    public static void main(String[] args) throws IOException {
        byte[] bytes;
        String file = "MetaspaceOom$Payload.class";
        try (InputStream in = MetaspaceOom.class.getResourceAsStream(file)) {
            bytes = in.readAllBytes();
        }
        // region fill
        List<Class<?>> kept = new ArrayList<>();
        try {
            while (true) kept.add(new OneShotLoader().define(bytes));
        } catch (OutOfMemoryError error) {
            int classes = kept.size();
            kept = null;
            System.out.println("加载了 " + classes + " 次，" + error);
        }
        // endregion fill
    }
}
