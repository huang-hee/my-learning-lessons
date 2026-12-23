package com.mll.notify;

import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/** 后台线程：一个转发，每个分区一个消费。应用就绪后启动，关闭时等手上的一条做完。 */
@Component
@ConditionalOnProperty("notify.workers")
public class Workers implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(Workers.class);

    private final OutboxRelay relay;
    private final NotificationConsumer consumer;
    private final NotifySettings settings;
    private final List<Thread> threads = new ArrayList<>();
    private volatile boolean running;

    public Workers(
            OutboxRelay relay, NotificationConsumer consumer, NotifySettings settings) {
        this.relay = relay;
        this.consumer = consumer;
        this.settings = settings;
    }

    @Override
    public void start() {
        running = true;
        threads.add(new Thread(() -> loop(() -> relay.relay() > 0), "relay"));
        for (int i = 0; i < settings.partitions(); i++) {
            int partition = i;
            threads.add(new Thread(
                    () -> loop(() -> consumer.poll(partition)), "partition-" + i));
        }
        threads.forEach(Thread::start);
    }

    // region loop
    /** 有事做就接着做，没事做歇一会儿。出错只记日志，循环不能停。 */
    private void loop(BooleanSupplier once) {
        while (running) {
            try {
                if (!once.getAsBoolean()) Thread.sleep(100);
            } catch (InterruptedException e) {
                return;
            } catch (RuntimeException e) {
                log.error("这一轮出错了，一秒后再试：{}", e.toString());
                pause();
            }
        }
    }
    // endregion loop

    private static void pause() {
        try {
            Thread.sleep(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public void stop() {
        running = false;
        for (Thread thread : threads) {
            try {
                thread.join(5000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        threads.clear();
    }

    @Override
    public boolean isRunning() {
        return running;
    }
}
