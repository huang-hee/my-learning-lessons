import com.sun.management.UnixOperatingSystemMXBean;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

/** Files.lines 打开了文件，终止操作不会替你关。 */
public class FileLines {
    // region leak
    static String firstError(Stream<String> lines) {
        return lines.filter(line -> line.startsWith("ERROR"))
                .findFirst()
                .orElse("没有");
    }

    /** 只取第一条错误，然后就不管这个流了。 */
    static String leak(Path file, List<Stream<String>> kept)
            throws IOException {
        Stream<String> lines = Files.lines(file);
        kept.add(lines);
        return firstError(lines);
    }
    // endregion leak

    // region close
    /** 圆括号里打开的流，离开花括号时一定会关。 */
    static String close(Path file) throws IOException {
        try (Stream<String> lines = Files.lines(file)) {
            return firstError(lines);
        }
    }
    // endregion close

    /** 这个进程现在打开了多少个文件。Windows 上查不到，返回 -1。 */
    static long openFiles() {
        return ManagementFactory.getOperatingSystemMXBean() instanceof UnixOperatingSystemMXBean unix
                ? unix.getOpenFileDescriptorCount()
                : -1;
    }

    public static void main(String[] args) throws IOException {
        Path file = Files.createTempFile("calls", ".log");
        Files.write(file, List.of("OK s1 claude 1200 -", "ERROR s1 claude 4100 -"));
        // region count
        System.out.println("第一条错误：" + close(file));

        long before = openFiles();
        for (int i = 0; i < 200; i++) close(file);
        System.out.println("用 try 读 200 次，多打开了 " + (openFiles() - before) + " 个文件");

        List<Stream<String>> kept = new ArrayList<>();
        for (int i = 0; i < 200; i++) leak(file, kept);
        System.out.println("不关，读 200 次，多打开了 " + (openFiles() - before) + " 个文件");
        // endregion count
        kept.forEach(Stream::close);
        Files.delete(file);
    }
}
