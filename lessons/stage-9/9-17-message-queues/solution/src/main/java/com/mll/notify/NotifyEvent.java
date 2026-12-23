package com.mll.notify;

import java.util.LinkedHashMap;
import java.util.Map;

/** 一件要通知用户的事。id 在产生时定下来，转发、重试、重放都带着同一个。 */
public record NotifyEvent(
        String id, String sessionId, String userId, String type, String detail) {

    /** Redis 流里的一条消息是一组字段。 */
    public Map<String, String> toFields() {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("id", id);
        fields.put("sessionId", sessionId);
        fields.put("userId", userId);
        fields.put("type", type);
        fields.put("detail", detail);
        return fields;
    }

    /** 缺了哪个字段就抛出 IllegalArgumentException。 */
    public static NotifyEvent fromFields(Map<String, String> fields) {
        return new NotifyEvent(
                required(fields, "id"),
                required(fields, "sessionId"),
                required(fields, "userId"),
                required(fields, "type"),
                required(fields, "detail"));
    }

    private static String required(Map<String, String> fields, String name) {
        String value = fields.get(name);
        if (value == null) throw new IllegalArgumentException("消息里没有 " + name);
        return value;
    }

    /** 通知的正文。不认识的类型抛出 IllegalArgumentException。 */
    public String text() {
        return switch (type) {
            case "run.succeeded" -> "运行完成：" + detail;
            case "run.failed" -> "运行失败：" + detail;
            case "approval.requested" -> "等你审批：" + detail;
            default -> throw new IllegalArgumentException("不认识的事件类型 " + type);
        };
    }
}
