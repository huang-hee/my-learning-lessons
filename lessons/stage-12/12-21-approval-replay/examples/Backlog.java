import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/** 工作台停机一夜，积了 60 条死信。刚恢复时它每秒只办得了 10 条，多出来的回 503。时间是模拟的。 */
public class Backlog {
    static final int CAPACITY = 10;
    static final int MAX_ATTEMPTS = 3;

    record Delivery(int id, int attempt) {}

    // #region send
    /** 按计划发送：键是第几秒，值是那一秒要发的。失败的等 5 秒、10 秒再试，三次以后回到死信。 */
    static void run(String title, TreeMap<Integer, List<Delivery>> plan) {
        int delivered = 0, dead = 0, refused = 0, last = 0;
        while (!plan.isEmpty()) {
            var now = plan.pollFirstEntry();
            int second = now.getKey(), handled = 0;
            for (Delivery each : now.getValue()) {
                if (handled < CAPACITY) {
                    handled++;
                    last = second;
                    continue;
                }
                refused++;
                if (each.attempt() == MAX_ATTEMPTS) {
                    dead++;
                } else {
                    plan.computeIfAbsent(second + 5 * each.attempt(), any -> new ArrayList<>())
                            .add(new Delivery(each.id(), each.attempt() + 1));
                }
            }
            delivered += handled;
        }
        System.out.printf("%s%n  送达 %d 条，又进死信 %d 条，被拒绝 %d 次，最后一条在第 %d 秒%n",
                title, delivered, dead, refused, last);
    }
    // #endregion send

    public static void main(String[] args) {
        // #region all
        var all = new TreeMap<Integer, List<Delivery>>();
        for (int id = 0; id < 60; id++) {
            all.computeIfAbsent(0, any -> new ArrayList<>()).add(new Delivery(id, 1));
        }
        run("一次全部重放", all);
        // #endregion all

        // #region batched
        var waiting = new ArrayDeque<Integer>();
        for (int id = 0; id < 60; id++) waiting.add(id);
        var batched = new TreeMap<Integer, List<Delivery>>();
        // 先放一条过去探路，送到了再继续
        batched.put(0, new ArrayList<>(List.of(new Delivery(waiting.remove(), 1))));
        for (int second = 1; !waiting.isEmpty(); second++) {
            var batch = new ArrayList<Delivery>();
            while (batch.size() < 8 && !waiting.isEmpty()) batch.add(new Delivery(waiting.remove(), 1));
            batched.put(second, batch);
        }
        run("先试一条，再每秒 8 条", batched);
        // #endregion batched
    }
}
