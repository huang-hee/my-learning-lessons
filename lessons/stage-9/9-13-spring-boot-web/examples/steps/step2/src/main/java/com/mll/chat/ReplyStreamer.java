package com.mll.chat;

// region head
import java.io.IOException;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 把模型给出的文字逐片写成 SSE。 */
@Service
public class ReplyStreamer {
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
        try {
            for (String token = tokens.next(); token != null; token = tokens.next()) {
                send(emitter, "delta", Map.of("text", token));
            }
            send(emitter, "done", Map.of());
            emitter.complete();
        } catch (IOException e) {
            // 客户端断开了，第 3 步处理
        }
    }
    // endregion pump

    // region send
    private static void send(SseEmitter emitter, String event, Object data)
            throws IOException {
        emitter.send(SseEmitter.event()
                .name(event)
                .data(data, MediaType.APPLICATION_JSON));
    }
    // endregion send
}
