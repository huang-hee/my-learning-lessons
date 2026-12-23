package com.mll.agentcore.store;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import org.springframework.stereotype.Component;

/** 写进数据库和发给模型的 JSON。用 Spring 配好的 ObjectMapper，和接口返回的格式一致。 */
@Component
public class Json {

    private final ObjectMapper mapper;
    private final ObjectReader strict;

    public Json(ObjectMapper mapper) {
        this.mapper = mapper;
        // Jackson 默认读完第一个值就停下，后面多出来的内容不管；JSON.parse 会报错，这里和它一致
        this.strict = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    public String write(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            // 写的都是自己定义的类型，写不出来是代码错误，没有调用方能处理
            throw new IllegalStateException(e);
        }
    }

    /** 解析外面来的 JSON，不合法时抛 JsonProcessingException，由调用方决定怎么说明。 */
    public JsonNode parse(String text) throws JsonProcessingException {
        return strict.readTree(text);
    }

    /** 读自己写进去的 JSON。 */
    public <T> T read(String json, Class<T> type) {
        try {
            return mapper.readValue(json, type);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("数据库里的 JSON 无法解析", e);
        }
    }
}
