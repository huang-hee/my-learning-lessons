package com.mll.chat;

import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ChatController {
    private final ChatModel model;

    public ChatController(ChatModel model) {
        this.model = model;
    }

    @PostMapping("/api/chat")
    public Map<String, String> chat(@Valid @RequestBody ChatRequest request) {
        // TODO 第 2 步：现在是等全部生成完，一次返回
        StringBuilder reply = new StringBuilder();
        try (TokenStream tokens = model.open(request.question())) {
            for (String token = tokens.next(); token != null; token = tokens.next()) {
                reply.append(token);
            }
        }
        return Map.of("text", reply.toString());
    }
}
