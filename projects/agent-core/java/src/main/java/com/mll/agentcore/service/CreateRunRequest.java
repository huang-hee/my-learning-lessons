package com.mll.agentcore.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Hashes;
import com.mll.agentcore.domain.Texts;
import java.util.ArrayList;
import java.util.List;

/** 发起任务的请求内容。sessionId、idempotencyKey 没有时为 null。 */
public record CreateRunRequest(String input, String sessionId, String idempotencyKey) {

    private static final int MAX_INPUT_LENGTH = 8000;

    // region 校验请求内容
    /**
     * 逐个字段检查，不直接把请求体绑定成 record：绑定时 Jackson 会把数字 123 转成字符串 "123"，
     * 而规格要求类型不对返回 400，并指出是哪个字段。
     */
    public static CreateRunRequest parse(JsonNode body, String idempotencyKey) {
        List<String> invalid = new ArrayList<>();
        // 请求头没有约定字符编码，只允许可见 ASCII，避免同样的字节解码成不同的键
        if (idempotencyKey != null && !idempotencyKey.matches("[!-~]{1,255}")) {
            invalid.add("Idempotency-Key");
        }
        String input = body.path("input").textValue();
        if (input == null || input.isEmpty() || Texts.length(input) > MAX_INPUT_LENGTH) {
            invalid.add("input");
        }
        JsonNode session = body.path("session_id");
        if (!session.isMissingNode() && !session.isNull() && !session.isTextual()) {
            invalid.add("session_id");
        }
        if (!invalid.isEmpty()) {
            throw ApiException.invalidRequest(invalid);
        }
        return new CreateRunRequest(input, session.textValue(), idempotencyKey);
    }
    // endregion 校验请求内容

    /** 判断同一个幂等键是不是同样的请求。中间用换行隔开，会话 id 里不会有换行，不会混淆。 */
    public String hash() {
        return Hashes.sha256(sessionId == null ? "new\n" + input : "in " + sessionId + "\n" + input);
    }
}
