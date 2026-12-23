package com.mll.agentcore.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Decision;
import java.util.List;

/** 对一个工具调用的决定。replacement 是批准时改过的参数，没改时为 null。 */
public record ApprovalRequest(Decision decision, JsonNode replacement) {

    public static ApprovalRequest parse(JsonNode body) {
        Decision decision = switch (body.path("decision").asText()) {
            case "approve" -> Decision.APPROVE;
            case "reject" -> Decision.REJECT;
            default -> throw ApiException.invalidRequest(List.of("decision"));
        };
        JsonNode arguments = body.get("arguments");
        if (arguments != null && (decision == Decision.REJECT || !arguments.isObject())) {
            throw ApiException.invalidRequest(List.of("arguments"));
        }
        return new ApprovalRequest(decision, arguments);
    }
}
