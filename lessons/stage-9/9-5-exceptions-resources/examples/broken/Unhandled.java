import java.io.IOException;

public class Unhandled {
    static String read(String id) throws IOException {
        throw new IOException("读取 " + id + " 失败");
    }

    public static void main(String[] args) {
        System.out.println(read("travel"));
    }
}
