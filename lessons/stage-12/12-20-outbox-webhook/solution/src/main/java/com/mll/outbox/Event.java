package com.mll.outbox;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;

/** 企业系统告诉工作台：哪张工单批准了。已经写好。 */
public record Event(String eventId, String ticketId, String externalId, String decision) {
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    public Event {
        if (blank(eventId) || blank(ticketId) || blank(externalId) || !"APPROVED".equals(decision)) {
            throw new IllegalArgumentException("审批事件需要事件号、本地工单号、企业工单号和 APPROVED 决定");
        }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }

    byte[] toBody() {
        try {
            return JSON.writeValueAsBytes(this);
        } catch (IOException error) {
            throw new IllegalStateException("无法生成审批事件", error);
        }
    }

    static Event fromBody(byte[] body) throws IOException {
        return JSON.readValue(body, Event.class);
    }
}
