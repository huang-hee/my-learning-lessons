import java.util.ArrayList;
import java.util.List;

/** 捕获变量：复制一份不变的值，或者改成对象里的字段。 */
public class Capture {
    // region counter
    static class Counter {
        int value;
    }
    // endregion counter

    public static void main(String[] args) {
        // region fixed
        Counter counter = new Counter();
        List<Runnable> jobs = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            int id = i;
            jobs.add(() -> System.out.println("任务 " + id));
            jobs.add(() -> counter.value++);
        }
        for (Runnable job : jobs) job.run();
        System.out.println("执行了 " + counter.value + " 次");
        // endregion fixed
    }
}
