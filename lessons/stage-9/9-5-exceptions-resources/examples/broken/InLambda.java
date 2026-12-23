import java.io.IOException;
import java.util.List;

public class InLambda {
    static String read(String id) throws IOException {
        return id + " 的内容";
    }

    public static void main(String[] args) {
        List<String> all = List.of("a", "b").stream().map(id -> read(id)).toList();
        System.out.println(all);
    }
}
