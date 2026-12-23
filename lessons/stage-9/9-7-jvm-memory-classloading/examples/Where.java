import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/** 把几块内存都用上一些再停住，留时间给 jcmd 查看。 */
public class Where {
    // region where
    static final List<byte[]> CACHE = new ArrayList<>();

    static int fill(int blocks) {
        int bytes = 1024 * 1024;
        for (int i = 0; i < blocks; i++) {
            byte[] block = new byte[bytes];
            CACHE.add(block);
        }
        return blocks * bytes;
    }
    // endregion where

    public static void main(String[] args) throws Exception {
        ByteBuffer direct = ByteBuffer.allocateDirect(20 * 1024 * 1024);
        fill(10);
        System.out.println("进程号 " + ProcessHandle.current().pid() + "，60 秒后退出");
        Thread.sleep(60_000);
        System.out.println(direct.capacity());
    }
}
