package demo;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.RepetitionInfo;

class WaitingTest {
    /** 在后台线程里做一件事，时间长短不一，做完调用 done。 */
    private static void runInBackground(RepetitionInfo info, Consumer<String> done) {
        long millis = new Random(info.getCurrentRepetition()).nextLong(5, 120);
        Thread.ofVirtual().start(() -> {
            try {
                Thread.sleep(millis);
            } catch (InterruptedException e) {
                return;
            }
            done.accept("完成");
        });
    }

    // region sleep
    @RepeatedTest(20)
    @DisplayName("睡 100 毫秒")
    void sleeping(RepetitionInfo info) throws Exception {
        List<String> results = new CopyOnWriteArrayList<>();
        runInBackground(info, results::add);
        Thread.sleep(100);
        assertThat(results).containsExactly("完成");
    }
    // endregion sleep

    // region latch
    @RepeatedTest(20)
    @DisplayName("等闩锁")
    void waiting(RepetitionInfo info) throws Exception {
        List<String> results = new CopyOnWriteArrayList<>();
        var done = new CountDownLatch(1);
        runInBackground(info, result -> {
            results.add(result);
            done.countDown();
        });
        assertThat(done.await(5, TimeUnit.SECONDS)).as("5 秒内做完").isTrue();
        assertThat(results).containsExactly("完成");
    }
    // endregion latch
}
