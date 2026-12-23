import java.util.ArrayList;
import java.util.List;

/** 每次申请 1 MB 并一直留着，直到堆放不下。用 -Xmx16m 运行。 */
public class HeapOom {
    public static void main(String[] args) {
        System.out.println("堆上限：" + Runtime.getRuntime().maxMemory() / 1024 / 1024 + " MB");
        // region fill
        List<byte[]> kept = new ArrayList<>();
        try {
            while (true) kept.add(new byte[1024 * 1024]);
        } catch (OutOfMemoryError error) {
            int blocks = kept.size();
            kept = null;
            System.out.println("放下了 " + blocks + " 块，" + error);
        }
        // endregion fill
        // region huge
        try {
            int[] all = new int[Integer.MAX_VALUE];
            System.out.println(all.length);
        } catch (OutOfMemoryError error) {
            System.out.println("一次要 20 亿个 int：" + error);
        }
        // endregion huge
    }
}
