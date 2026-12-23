package com.mll.chat;

// region head
import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 把模型给出的文字逐片写成 SSE。 */
@Service
public class ReplyStreamer {
    private static final Logger log = LoggerFactory.getLogger(ReplyStreamer.class);
    private static final Event TIMED_OUT =
            new Event("error", ApiError.of("timeout", "生成时间太长，已经停止"));

    private final AfterReturn afterReturn;
    private final AsyncTaskExecutor executor;
    private final ChatProperties properties;

    public ReplyStreamer(
            AfterReturn afterReturn, AsyncTaskExecutor executor, ChatProperties properties) {
        this.afterReturn = afterReturn;
        this.executor = executor;
        this.properties = properties;
    }

    /** 一条要发给客户端的事件。 */
    private record Event(String name, Object data) {
        boolean last() {
            return name.equals("done") || name.equals("error");
        }
    }
    // endregion head

    // region stream
    /** 马上返回；文字由另一个线程发送。 */
    public SseEmitter stream(TokenStream tokens) {
        // 0 表示容器不计时，总时限由 write 负责
        SseEmitter emitter = new SseEmitter(0L);
        // 有上限：客户端收得慢时，不会在内存里越攒越多
        BlockingQueue<Event> queue = new ArrayBlockingQueue<>(64);
        afterReturn.execute(() -> {
            Future<?> reader = executor.submit(() -> read(tokens, queue));
            try {
                write(emitter, queue);
            } finally {
                // 说完、出错、断开、超时，都会走到这里
                reader.cancel(true);
                tokens.close();
            }
        });
        return emitter;
    }
    // endregion stream

    // region read
    /** 从模型取，放进队列。队列满了就停下来等。 */
    private void read(TokenStream tokens, BlockingQueue<Event> queue) {
        try {
            try {
                for (String token = tokens.next(); token != null; token = tokens.next()) {
                    queue.put(new Event("delta", Map.of("text", token)));
                }
                queue.put(new Event("done", Map.of()));
            } catch (RuntimeException | Error e) {
                queue.put(new Event("error", describe(e)));
                log.warn("生成中断", e);
            }
        } catch (InterruptedException e) {
            // 发送线程已经结束，没有人要了
        }
    }
    // endregion read

    // region write
    /** 从队列取，发给客户端。只有这一个线程往 emitter 里写。 */
    private void write(SseEmitter emitter, BlockingQueue<Event> queue) {
        long deadline = System.nanoTime() + properties.timeout().toNanos();
        try {
            boolean last = false;
            while (!last) {
                long left = deadline - System.nanoTime();
                long wait = Math.min(left, properties.heartbeat().toNanos());
                Event event = left > 0 ? queue.poll(wait, TimeUnit.NANOSECONDS) : TIMED_OUT;
                if (event == null) {
                    emitter.send(SseEmitter.event().comment("ping"));
                } else {
                    send(emitter, event.name(), event.data());
                    last = event.last();
                }
            }
        } catch (IOException | IllegalStateException e) {
            log.info("客户端断开：{}", e.getMessage());
        } catch (InterruptedException e) {
            // 应用正在关闭
        } finally {
            emitter.complete();
        }
    }
    // endregion write

    // region describe
    /** 异常原文只进日志，这里给客户端一句说明。 */
    private static ApiError describe(Throwable e) {
        return e instanceof ModelException
                ? ApiError.of("upstream_error", "模型服务暂时不可用")
                : ApiError.of("internal_error", "服务内部出错了");
    }
    // endregion describe

    // region send
    private static void send(SseEmitter emitter, String event, Object data)
            throws IOException {
        emitter.send(SseEmitter.event()
                .name(event)
                .data(data, MediaType.APPLICATION_JSON));
    }
    // endregion send
}
