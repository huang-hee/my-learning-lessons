import java.util.ArrayList;
import java.util.List;

/** 编译不过：Lambda 捕获的局部变量不能再改。 */
public class CaptureLoop {
    public static void main(String[] args) {
        // region capture
        int count = 0;
        List<Runnable> jobs = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            jobs.add(() -> System.out.println("任务 " + i));
            jobs.add(() -> count++);
        }
        // endregion capture
    }
}
