package com.mll.agentcore.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Texts;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.store.Json;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.stereotype.Component;

/** 读 JSON 请求体。不用 @RequestBody：它看 Content-Type，也不限制大小，出错时说不清是哪里不对。 */
@Component
public class RequestBodies {

    private static final int MAX_BYTES = 1024 * 1024;
    /** 发现超限后最多再读掉这么多。不读完就关连接的话，客户端看到的是连接被重置，收不到 400。 */
    private static final long MAX_DISCARD_BYTES = 8L * 1024 * 1024;

    private final Json json;

    public RequestBodies(Json json) {
        this.json = json;
    }

    // region 读取请求体
    /** 请求体必须是一个 JSON 对象，任何不对都是 400，出错的字段记为 body。 */
    public JsonNode readObject(HttpServletRequest request) {
        try {
            JsonNode body = json.parse(StandardCharsets.UTF_8.newDecoder()
                    // 默认遇到不合法的字节就抛 CharacterCodingException，它也是 IOException；
                    // 用 new String(bytes, UTF_8) 的话会悄悄换成 U+FFFD
                    .decode(ByteBuffer.wrap(readBytes(request.getInputStream())))
                    .toString());
            if (body.isObject() && Texts.wellFormed(body)) {
                return body;
            }
        } catch (IOException e) {
            // 和格式不对一样处理：下面统一抛 400
        }
        throw ApiException.invalidRequest(List.of("body"));
    }

    private static byte[] readBytes(InputStream in) throws IOException {
        byte[] bytes = in.readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) {
            byte[] discard = new byte[64 * 1024];
            long discarded = 0;
            for (int n = 0; n != -1 && discarded < MAX_DISCARD_BYTES; n = in.read(discard)) {
                discarded += n;
            }
            throw new IOException("请求体超过 1 MiB");
        }
        return bytes;
    }
    // endregion 读取请求体
}
