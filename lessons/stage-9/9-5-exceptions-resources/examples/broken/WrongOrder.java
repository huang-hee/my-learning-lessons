import java.io.FileNotFoundException;
import java.io.IOException;

public class WrongOrder {
    static void read() throws IOException {
        throw new FileNotFoundException("travel.txt");
    }

    public static void main(String[] args) {
        try {
            read();
        } catch (IOException e) {
            System.out.println("读取失败");
        } catch (FileNotFoundException e) {
            System.out.println("文件不存在");
        }
    }
}
