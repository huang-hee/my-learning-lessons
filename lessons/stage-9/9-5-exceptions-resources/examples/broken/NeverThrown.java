import java.io.IOException;

public class NeverThrown {
    public static void main(String[] args) {
        try {
            System.out.println("这里没有任何一行会抛出 IOException");
        } catch (IOException e) {
            System.out.println("永远到不了");
        }
    }
}
