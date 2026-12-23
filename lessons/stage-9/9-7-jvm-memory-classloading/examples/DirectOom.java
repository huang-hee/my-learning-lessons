import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/** 每次申请 1 MB 直接内存并一直留着。用 -XX:MaxDirectMemorySize=16m 运行。 */
public class DirectOom {
    public static void main(String[] args) {
        // region fill
        List<ByteBuffer> kept = new ArrayList<>();
        try {
            while (true) kept.add(ByteBuffer.allocateDirect(1024 * 1024));
        } catch (OutOfMemoryError error) {
            System.out.println("放下了 " + kept.size() + " 块，" + error);
        }
        // endregion fill
        long used = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
        System.out.println("这时堆只用了 " + used / 1024 / 1024 + " MB");
    }
}
