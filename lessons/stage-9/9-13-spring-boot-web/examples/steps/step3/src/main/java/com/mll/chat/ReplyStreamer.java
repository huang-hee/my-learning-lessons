package com.mll.chat;

// region head
import java.io.IOException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 把模型给出的文字逐片写成 SSE。 */
@Service
public class ReplyStreamer {
    private static final Logger log = LoggerFactory.getLogger(ReplyStreamer.class);

    private final AfterReturn afterReturn;

    public ReplyStreamer(AfterReturn afterReturn) {
        this.afterReturn = afterReturn;
    }
    // endregion head

    // region stream
    /** 马上返回；文字由另一个线程发送。 */
    public SseEmitter stream(TokenStream tokens) {
        SseEmitter emitter = new SseEmitter(0L);
        afterReturn.execute(() -> pump(emitter, tokens));
        return emitter;
    }
    // endregion stream

    // region pump
    private void pump(SseEmitter emitter, TokenStream tokens) {
        try (tokens) {
            for (String token = tokens.next(); token != null; token = tokens.next()) {
                send(emitter, "delta", Map.of("text", token));
            }
            send(emitter, "done", Map.of());
        } catch (IOException e) {
            log.info("客户端断开：{}", e.getMessage());
        } catch (RuntimeException | Error e) {
            // 没有人替后台线程接异常，漏掉一种，客户端就不知道出了错
            fail(emitter, e);
        } finally {
            emitter.complete();
        }
    }
    // endregion pump

    // region fail
    /** 响应已经是 200 了，出错只能写成一条事件。 */
    private void fail(SseEmitter emitter, Throwable e) {
        log.warn("生成中断", e);
        try {
            send(emitter, "error", describe(e));
        } catch (IOException | IllegalStateException gone) {
            log.info("客户端已经断开，不再发送错误");
        }
    }
    // endregion fail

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
