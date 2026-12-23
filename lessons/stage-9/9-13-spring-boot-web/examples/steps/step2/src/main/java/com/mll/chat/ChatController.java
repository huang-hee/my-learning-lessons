package com.mll.chat;

import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
public class ChatController {
    private final ChatModel model;
    private final ReplyStreamer streamer;

    public ChatController(ChatModel model, ReplyStreamer streamer) {
        this.model = model;
        this.streamer = streamer;
    }

    @PostMapping("/api/chat")
    public ResponseEntity<SseEmitter> chat(@Valid @RequestBody ChatRequest request) {
        // 先连上模型：这一步出错时响应还没开始，能返回 502
        TokenStream tokens = model.open(request.question());
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache())
                .header("X-Accel-Buffering", "no")
                .body(streamer.stream(tokens));
    }
}
