package com.mll.agentcore.web;

import com.mll.agentcore.domain.Message;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.store.MessageStore;
import com.mll.agentcore.store.SessionStore;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SessionController {

    record MessagesBody(List<Message> messages) {}

    private final SessionStore sessions;
    private final MessageStore messages;

    public SessionController(SessionStore sessions, MessageStore messages) {
        this.sessions = sessions;
        this.messages = messages;
    }

    // region 会话消息接口
    @GetMapping("/v1/sessions/{sessionId}/messages")
    MessagesBody list(@AuthenticationPrincipal String owner, @PathVariable String sessionId) {
        if (!sessions.exists(sessionId, owner)) {
            throw ApiException.notFound("会话");
        }
        return new MessagesBody(messages.list(sessionId));
    }
    // endregion 会话消息接口
}
