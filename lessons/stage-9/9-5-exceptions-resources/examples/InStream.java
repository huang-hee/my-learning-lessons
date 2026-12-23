import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.function.Function;

public class InStream {
    static String read(String id) throws IOException {
        if (id.equals("b")) throw new IOException("读取 b 失败");
        return id + " 的内容";
    }

    // region wrap
    @FunctionalInterface
    interface Reading<T, R> {
        R apply(T input) throws IOException;
    }

    /** 把会抛 IOException 的函数，包成 map 能接受的 Function。 */
    static <T, R> Function<T, R> unchecked(Reading<T, R> reading) {
        return input -> {
            try {
                return reading.apply(input);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        };
    }
    // endregion wrap

    public static void main(String[] args) {
        // region use
        try {
            List<String> all = List.of("a", "b", "c").stream().map(unchecked(InStream::read)).toList();
            System.out.println(all);
        } catch (UncheckedIOException e) {
            IOException original = e.getCause();
            System.out.println("取出原来的异常：" + original.getMessage());
        }
        // endregion use
    }
}
