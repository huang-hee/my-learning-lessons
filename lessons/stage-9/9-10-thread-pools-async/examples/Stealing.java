import java.util.concurrent.ForkJoinPool;
import java.util.concurrent.RecursiveTask;

/** 把大任务拆成小任务，闲着的线程去别人那里拿。 */
public class Stealing {
    // region task
    static class Sum extends RecursiveTask<Long> {
        final int[] numbers;
        final int from;
        final int to;

        Sum(int[] numbers, int from, int to) {
            this.numbers = numbers;
            this.from = from;
            this.to = to;
        }

        @Override
        protected Long compute() {
            if (to - from <= 10_000) {
                long sum = 0;
                for (int i = from; i < to; i++) sum += numbers[i];
                return sum;
            }
            int middle = (from + to) >>> 1;
            Sum left = new Sum(numbers, from, middle);
            Sum right = new Sum(numbers, middle, to);
            left.fork(); // 放进自己的队列，谁闲着谁来拿
            return right.compute() + left.join();
        }
    }
    // endregion task

    public static void main(String[] args) {
        int[] numbers = new int[10_000_000];
        for (int i = 0; i < numbers.length; i++) numbers[i] = i % 10;
        // region run
        ForkJoinPool pool = new ForkJoinPool(4);
        System.out.println("和：" + pool.invoke(new Sum(numbers, 0, numbers.length)));
        System.out.println("从别人队列里拿走的任务：" + pool.getStealCount() + " 个");
        // endregion run
        pool.shutdown();
    }
}
