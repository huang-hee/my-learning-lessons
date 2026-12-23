import java.util.ArrayDeque;
import java.util.Comparator;
import java.util.Deque;
import java.util.EnumMap;
import java.util.Map;
import java.util.PriorityQueue;

/** ArrayDeque、PriorityQueue、EnumMap 各适合什么。 */
public class Queues {
    // region job
    enum Level { INFO, WARN, ERROR }

    record Job(String name, int priority) {}
    // endregion job

    public static void main(String[] args) {
        // region deque
        Deque<String> jobs = new ArrayDeque<>();
        jobs.addLast("j1");
        jobs.addLast("j2");
        jobs.addLast("j3");
        System.out.println("当队列，先进先出：" + jobs.pollFirst());
        System.out.println("当栈，后进先出：" + jobs.pollLast());
        // endregion deque

        // region priority
        PriorityQueue<Job> urgent =
                new PriorityQueue<>(
                        Comparator.comparingInt(job -> job.priority()));
        urgent.add(new Job("发周报", 5));
        urgent.add(new Job("批准付款", 1));
        urgent.add(new Job("整理笔记", 9));
        urgent.add(new Job("回复用户", 2));
        System.out.print("遍历：");
        for (Job job : urgent) System.out.print(job.name() + " ");
        System.out.print("\n逐个 poll：");
        while (!urgent.isEmpty()) System.out.print(urgent.poll().name() + " ");
        System.out.println();
        // endregion priority

        // region enum-map
        Map<Level, Integer> counts = new EnumMap<>(Level.class);
        counts.merge(Level.ERROR, 1, Integer::sum);
        counts.merge(Level.INFO, 1, Integer::sum);
        counts.merge(Level.ERROR, 1, Integer::sum);
        System.out.println("EnumMap 按枚举声明的顺序：" + counts);
        // endregion enum-map
    }
}
