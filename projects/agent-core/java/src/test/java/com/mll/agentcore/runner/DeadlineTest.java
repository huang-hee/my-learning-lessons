package com.mll.agentcore.runner;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class DeadlineTest {

    private static final Duration LONG = Duration.ofSeconds(30);

    @Test
    @DisplayName("按时完成返回结果；抛出的异常原样抛出")
    void passesThrough() throws Exception {
        assertThat(Deadline.callWithin(LONG, () -> "好")).isEqualTo("好");
        IOException failure = new IOException("连接断开");
        assertThatThrownBy(() -> Deadline.callWithin(LONG, () -> {
            throw failure;
        })).isSameAs(failure);
    }

    @Test
    @DisplayName("超时后不再等，并中断还在执行的线程")
    void interruptsOnTimeout() throws Exception {
        CountDownLatch interrupted = new CountDownLatch(1);
        assertThatThrownBy(() -> Deadline.callWithin(Duration.ofMillis(200), () -> {
            sleepUntilInterrupted(interrupted);
            return null;
        })).isInstanceOf(TimeoutException.class);
        assertThat(interrupted.await(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    @DisplayName("等待的线程被中断时，里面的工作也被中断：取消靠它一层层传下去")
    void propagatesInterrupt() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        Thread caller = Thread.ofVirtual().start(() -> {
            try {
                Deadline.callWithin(LONG, () -> {
                    started.countDown();
                    sleepUntilInterrupted(interrupted);
                    return null;
                });
            } catch (Exception e) {
                // 这里只关心里面的线程有没有停下
            }
        });
        started.await();
        caller.interrupt();
        assertThat(interrupted.await(10, TimeUnit.SECONDS)).isTrue();
    }

    private static void sleepUntilInterrupted(CountDownLatch interrupted) {
        try {
            Thread.sleep(LONG);
        } catch (InterruptedException e) {
            interrupted.countDown();
        }
    }
}
