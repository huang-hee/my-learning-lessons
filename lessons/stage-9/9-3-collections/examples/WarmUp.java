import java.util.ArrayList;
import java.util.List;

/** 同一段代码跑第 1 遍和跑第 10000 遍，耗时差多少。 */
public class WarmUp {
    static volatile int sink;

    public static void main(String[] args) {
        // region warm-up
        List<Integer> list = new ArrayList<>();
        for (int i = 0; i < 10_000; i++) list.add(i);
        for (int round = 1; round <= 10_000; round++) {
            long start = System.nanoTime();
            int total = 0;
            for (int value : list) total += value;
            long micros = (System.nanoTime() - start) / 1000;
            sink = total;
            if (round == 1 || round == 10 || round == 100 || round == 10_000) {
                System.out.println("第 " + round + " 遍：" + micros + " 微秒");
            }
        }
        // endregion warm-up
    }
}
