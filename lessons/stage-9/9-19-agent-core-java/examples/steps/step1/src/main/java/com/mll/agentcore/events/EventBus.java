package com.mll.agentcore.events;

import com.mll.agentcore.Todo;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.event.EventListener;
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
            // TODO 第 3 步：signal 是一个信号量：来一次通知 release 一次。等它，等到之后把攒下的都用掉。
            throw Todo.unfinished(3, "EventBus.await");
        }

        /** 服务正在停机：连接应当结束，让客户端重连。 */
        public boolean stopped() {
            return closed;
        }

        @Override
        public void close() {
            // TODO 第 3 步：从 subscriptions 里删掉自己；这个任务没有订阅者了，就把整项删掉。
        }
    }

    // endregion 一条订阅

    // region 登记与通知
    public Subscription subscribe(String runId) {
        // TODO 第 3 步：把新的 Subscription 加进 subscriptions。几个线程可能同时在加、在删，用 compute。
        throw Todo.unfinished(3, "EventBus.subscribe");
    }

    @EventListener
    public void onRunAdvanced(RunEvents.RunAdvanced event) {
        // TODO 第 3 步：唤醒这个任务的每一个订阅者。什么时候执行，由方法上的注解决定，现在是发布时立即执行。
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
