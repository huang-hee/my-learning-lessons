package com.mll.lesson;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** 把对话记录导出成文字，一条消息一行：角色：内容。 */
public final class TranscriptExporter {
    private TranscriptExporter() {}

    // region export
    /** 用 UTF-8 写进 out，不关闭它。 */
    public static void export(List<Message> messages, OutputStream out) throws IOException {
        var text = new StringBuilder();
        for (Message message : messages) {
            text.append(message.role()).append('：').append(message.text()).append('\n');
        }
        out.write(text.toString().getBytes(StandardCharsets.UTF_8));
    }
    // endregion export
}
