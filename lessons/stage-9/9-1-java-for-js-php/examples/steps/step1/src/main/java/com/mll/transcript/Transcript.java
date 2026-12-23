package com.mll.transcript;

/** 统计和输出一组消息。 */
public final class Transcript {
    private static final int MAX_PREVIEW = 20;

    private Transcript() {}

    /** 数出属于某个会话的消息。conversationId 传 null 时数草稿。 */
    public static int count(Message[] messages, Long conversationId) {
        return 0;
    }

    /** 每条消息一行，跳过系统消息，最后一行是全部消息的总费用。 */
    public static String render(Message[] messages) {
        return "";
    }
}
