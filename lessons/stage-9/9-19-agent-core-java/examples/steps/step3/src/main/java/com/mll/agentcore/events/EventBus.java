package com.mll.agentcore.events;

import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 把「任务有新事件了」通知给在线的事件流连接。只传信号，不传事件：
 * 内容由每个连接自己从数据库读，所以没有要限制大小的队列，通知合并、重复、乱序都不影响结果。
 */
@Component
public class EventBus implements SmartLifecycle {

    private final Map<String, Set<Subscription>> subscriptions = new ConcurrentHashMap<>();
    private volatile boolean closed;

    // region 一条订阅
    /** 一条事件流连接的订阅。用 try-with-resources 关闭，否则会一直留在内存里。 */
    public final class Subscription implements AutoCloseable {

        private final String runId;
        private final Semaphore signal = new Semaphore(0);

        private Subscription(String runId) {
            this.runId = runId;
        }

        /** 等到有新事件或超时，返回是不是等到了。调用之前就来过的通知也算，不会错过。 */
        public boolean await(Duration timeout) throws InterruptedException {
            boolean signalled = signal.tryAcquire(timeout.toMillis(), TimeUnit.MILLISECONDS);
            // 攒了几个信号也只查一次库
            signal.drainPermits();
            return signalled;
        }

        /** 服务正在停机：连接应当结束，让客户端重连。 */
        public boolean stopped() {
            return closed;
        }

        @Override
        public void close() {
            // compute 对同一个键是原子的：删掉最后一个订阅者的同时，不会有别的线程正往这个集合里加
            subscriptions.computeIfPresent(runId, (id, all) -> {
                all.remove(this);
                return all.isEmpty() ? null : all;
            });
        }
    }

    // endregion 一条订阅

    // region 登记与通知
    public Subscription subscribe(String runId) {
        Subscription subscription = new Subscription(runId);
        subscriptions.compute(runId, (id, all) -> {
            Set<Subscription> set = all == null ? ConcurrentHashMap.newKeySet() : all;
            set.add(subscription);
            return set;
        });
        return subscription;
    }

    /** 事务提交之后才执行，所以被唤醒的连接一定查得到这个事件；事务回滚时不会执行。 */
    @TransactionalEventListener
    public void onRunAdvanced(RunEvents.RunAdvanced event) {
        subscriptions.getOrDefault(event.runId(), Set.of()).forEach(s -> s.signal.release());
    }
    // endregion 登记与通知

    public int subscriberCount(String runId) {
        return subscriptions.getOrDefault(runId, Set.of()).size();
    }

    // region 停机时关闭事件流
    /**
     * 停机按 phase 从大到小进行。默认值最大，排在 Tomcat 的「等请求处理完」前面：
     * 事件流是不会自己结束的请求，不先叫醒它们，Tomcat 会一直等到超时。
     */
    @Override
    public int getPhase() {
        return SmartLifecycle.DEFAULT_PHASE;
    }

    @Override
    public void stop() {
        closed = true;
        subscriptions.values().forEach(all -> all.forEach(s -> s.signal.release()));
    }

    @Override
    public void start() {
        closed = false;
    }

    @Override
    public boolean isRunning() {
        return !closed;
    }
    // endregion 停机时关闭事件流
}
