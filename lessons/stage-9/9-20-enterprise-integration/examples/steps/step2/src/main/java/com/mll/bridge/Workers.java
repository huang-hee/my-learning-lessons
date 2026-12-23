package com.mll.bridge;

import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/** 三个后台线程：发送、处理回调、清理过期。应用就绪后启动，关闭时等手上的一件做完。 */
@Component
@ConditionalOnProperty("bridge.workers")
public class Workers implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(Workers.class);

    private final OutboxDispatcher dispatcher;
    private final InboxProcessor inbox;
    private final ApprovalService approvals;
    private final List<Thread> threads = new ArrayList<>();
    private volatile boolean running;

    Workers(OutboxDispatcher dispatcher, InboxProcessor inbox, ApprovalService approvals) {
        this.dispatcher = dispatcher;
        this.inbox = inbox;
        this.approvals = approvals;
    }

    // region workers
    @Override
    public void start() {
        running = true;
        threads.add(new Thread(() -> loop(dispatcher::dispatchNext), "outbox"));
        threads.add(new Thread(() -> loop(inbox::processNext), "inbox"));
        threads.add(new Thread(() -> loop(() -> approvals.expireOverdue() > 0), "expiry"));
        threads.forEach(Thread::start);
    }

    /** 有事做就接着做，没事做歇一会儿。出错只记日志，循环不能停。 */
    private void loop(BooleanSupplier once) {
        while (running) {
            try {
                if (!once.getAsBoolean()) Thread.sleep(200);
            } catch (InterruptedException e) {
                return;
            } catch (RuntimeException | Error e) {
                log.error("这一轮出错了，一秒后再试：{}", describe(e));
                pause();
            }
        }
    }
    // endregion workers

    /** 只写类名和出错的位置：异常的说明里可能带着请求头、SQL 参数。 */
    private static String describe(Throwable error) {
        StringBuilder text = new StringBuilder();
        for (Throwable one = error; one != null; one = one.getCause()) {
            text.append(text.isEmpty() ? "" : "，原因 ").append(one.getClass().getName());
        }
        StackTraceElement[] stack = error.getStackTrace();
        return stack.length == 0 ? text.toString() : text + "，在 " + stack[0];
    }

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
