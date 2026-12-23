package com.mll.agentcore.llm;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * 从字节流里逐条读出 SSE 消息的 data。读到哪就阻塞在哪，所以写成普通的循环。
 *
 * <p>先按字节找行尾、攒够一整行再解码：换行符的字节不会出现在汉字的 UTF-8 编码中间，
 * 网络分片切在一个汉字中间也不影响。
 */
final class SseReader {

    /** 单个事件的上限。流没有总长度，不设上限的话，一条不换行的数据就能占满内存。 */
    private static final int MAX_EVENT_BYTES = 1024 * 1024;

    private final InputStream in;
    private boolean afterCarriageReturn;

    SseReader(InputStream in) {
        this.in = new BufferedInputStream(in);
    }

    /** 下一条消息的 data；流结束时返回 null，没有以空行收尾的半条消息丢弃。 */
    String next() throws IOException {
        StringBuilder data = null;
        int dataBytes = 0;
        while (true) {
            byte[] line = readLine(MAX_EVENT_BYTES - dataBytes);
            if (line == null) {
                return null;
            }
            if (line.length == 0) {
                if (data != null) {
                    return data.toString();
                }
                continue;
            }
            String text = new String(line, StandardCharsets.UTF_8);
            // 注释行和 event、id、retry 在这里用不到
            if (text.startsWith("data:")) {
                dataBytes += line.length;
                data = data == null ? new StringBuilder() : data.append('\n');
                data.append(text, text.startsWith("data: ") ? 6 : 5, text.length());
            }
        }
    }

    // region 按字节分行
    /**
     * 读一行，不含行尾。行尾可以是 LF、CRLF 或单独的 CR。
     * 读到 CR 立即算一行，记下来，下一个字节如果是 LF 就跳过；先等下一个字节再决定的话，
     * 用 CR 分行的服务会让最后一行一直卡住。
     */
    private byte[] readLine(int limit) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        while (true) {
            int b = in.read();
            if (b == '\n' && afterCarriageReturn) {
                afterCarriageReturn = false;
                continue;
            }
            afterCarriageReturn = b == '\r';
            if (b == -1) {
                return null;
            }
            if (b == '\n' || b == '\r') {
                return line.toByteArray();
            }
            line.write(b);
            if (line.size() > limit) {
                throw new ModelException("llm_error", "模型的单个事件超过 1 MiB");
            }
        }
    }
    // endregion 按字节分行
}
