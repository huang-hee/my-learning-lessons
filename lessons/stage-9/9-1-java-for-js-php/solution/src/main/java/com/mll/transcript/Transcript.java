package com.mll.transcript;

import java.util.Objects;

/** 统计和输出一组消息。 */
public final class Transcript {
    private static final int MAX_PREVIEW = 20;

    private Transcript() {}

    // region count
    /** 数出属于某个会话的消息。conversationId 传 null 时数草稿。 */
    public static int count(Message[] messages, Long conversationId) {
        int count = 0;
        for (Message message : messages) {
            if (Objects.equals(message.conversationId(), conversationId)) count++;
        }
        return count;
    }
    // endregion count

    // region render
    /** 每条消息一行，跳过系统消息，最后一行是全部消息的总费用。 */
    public static String render(Message[] messages) {
        StringBuilder out = new StringBuilder();
        Money total = Money.ZERO;
        for (Message message : messages) {
            total = total.plus(message.cost());
            if (message.role() == Role.SYSTEM) continue;
            out.append(speaker(message.role()))
                    .append("：")
                    .append(TextTools.preview(message.content(), MAX_PREVIEW))
                    .append('\n');
        }
        return out.append("费用：").append(total).toString();
    }

    private static String speaker(Role role) {
        return switch (role) {
            case SYSTEM -> "系统";
            case USER -> "用户";
            case ASSISTANT -> "助手";
            case TOOL -> "工具";
        };
    }
    // endregion render
}
