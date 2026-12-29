package com.mll.studio.contracts;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.Nulls;
import com.fasterxml.jackson.core.JsonGenerationException;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonParseException;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.core.util.JsonGeneratorDelegate;
import com.fasterxml.jackson.core.util.JsonParserDelegate;
import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.DeserializationConfig;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.SerializerProvider;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.deser.BeanDeserializerModifier;
import com.fasterxml.jackson.databind.deser.std.DelegatingDeserializer;
import com.fasterxml.jackson.databind.deser.std.StdScalarDeserializer;
import com.fasterxml.jackson.databind.introspect.BeanPropertyDefinition;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fasterxml.jackson.databind.ser.std.StdScalarSerializer;
import com.fasterxml.jackson.databind.type.LogicalType;
import java.io.IOException;
import java.io.StringWriter;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Map;

/**
 * 读写契约里的类型。读进来的都合规，不合规时抛 JsonProcessingException。
 *
 * <p>不要用 Spring 配好的 ObjectMapper 读写它们：它会把 30.5 截成 30，忽略资产里不认识的字段，时间也不是三位毫秒。
 */
public final class Contracts {

    private static final DateTimeFormatter TIME =
            DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private static final JsonMapper MAPPER = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            // 不把 "1" 当成 1、把 1 当成 "1"、把 "" 当成 null
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .withCoercionConfigDefaults(config ->
                    config.setCoercion(CoercionInputShape.EmptyString, CoercionAction.Fail))
            .withCoercionConfig(LogicalType.Textual, config -> {
                for (CoercionInputShape shape : new CoercionInputShape[] {
                        CoercionInputShape.Integer, CoercionInputShape.Float, CoercionInputShape.Boolean}) {
                    config.setCoercion(shape, CoercionAction.Fail);
                }
            })
            // 可选字段没有值就不写
            .serializationInclusion(JsonInclude.Include.NON_NULL)
            .addModule(new SimpleModule()
                    .addSerializer(Instant.class, new TimeSerializer())
                    .addDeserializer(Instant.class, new TimeDeserializer())
                    .setDeserializerModifier(new RejectNulls()))
            .build();

    private static final ObjectReader ASSETS = MAPPER.reader();
    private static final ObjectReader MESSAGES =
            ASSETS.without(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    private Contracts() {
    }

    /** 读资产正文：定义、计划、清单、规则、智能体定义。不认识的字段报错。 */
    public static <T> T readAsset(String json, Class<T> type) throws JsonProcessingException {
        return read(json, ASSETS.forType(type));
    }

    /** 读事件和协议消息。不认识的字段忽略。 */
    public static <T> T readMessage(String json, Class<T> type) throws JsonProcessingException {
        return read(json, MESSAGES.forType(type));
    }

    /** NaN、无穷大和超出双精度范围的数写不出来，抛 JsonProcessingException。 */
    public static String write(Object value) throws JsonProcessingException {
        StringWriter text = new StringWriter();
        try (JsonGenerator out = new FiniteNumbers(MAPPER.createGenerator(text))) {
            MAPPER.writeValue(out, value);
        } catch (JsonProcessingException e) {
            throw e;
        } catch (IOException e) {
            throw JsonMappingException.fromUnexpectedIOE(e);
        }
        return text.toString();
    }

    /** 契约的时间格式：UTC，固定三位毫秒，再往下的舍去。 */
    public static String formatTime(Instant time) {
        return TIME.format(time);
    }

    /** 只收契约的格式，不对时抛 IllegalArgumentException 或 DateTimeException。 */
    public static Instant parseTime(String text) {
        Check.format("时间", text, Format.TIMESTAMP);
        return Instant.parse(text);
    }

    /** 载荷是消息的一部分，不认识的字段忽略。 */
    static <T> T readPayload(Map<String, JsonNode> data, Class<T> type) throws JsonProcessingException {
        return MESSAGES.treeToValue(MAPPER.createObjectNode().setAll(data), type);
    }

    private static <T> T read(String json, ObjectReader reader) throws JsonProcessingException {
        T value;
        try (JsonParser in = new FiniteParser(reader.createParser(json))) {
            value = reader.readValue(in);
        } catch (JsonProcessingException e) {
            throw e;
        } catch (IOException e) {
            throw JsonMappingException.fromUnexpectedIOE(e);
        }
        if (value == null) {
            throw new JsonMappingException(null, "内容不能是 null");
        }
        return value;
    }

    /**
     * 写成 null 的字段不收，标了 {@code @JsonSetter(nulls = Nulls.SET)} 的除外。
     * Jackson 自己的 Nulls.FAIL 对 record 用不了：没写的字段也会被它当成 null。
     */
    private static final class RejectNulls extends BeanDeserializerModifier {
        private static final long serialVersionUID = 1L;

        @Override
        public JsonDeserializer<?> modifyDeserializer(
                DeserializationConfig config, BeanDescription type, JsonDeserializer<?> deserializer) {
            if (!type.getBeanClass().isRecord()) {
                return deserializer;
            }
            String[] fields = type.findProperties().stream()
                    .filter(property -> property.getMetadata().getValueNulls() != Nulls.SET)
                    .map(BeanPropertyDefinition::getName)
                    .toArray(String[]::new);
            return new RecordDeserializer(deserializer, fields);
        }
    }

    private static final class RecordDeserializer extends DelegatingDeserializer {
        private static final long serialVersionUID = 1L;

        private final String[] fields;

        RecordDeserializer(JsonDeserializer<?> record, String[] fields) {
            super(record);
            this.fields = fields;
        }

        @Override
        protected JsonDeserializer<?> newDelegatingInstance(JsonDeserializer<?> record) {
            return new RecordDeserializer(record, fields);
        }

        @Override
        public Object deserialize(JsonParser in, DeserializationContext context) throws IOException {
            JsonNode tree = context.readTree(in);
            for (String field : fields) {
                if (tree.path(field).isNull()) {
                    return context.reportInputMismatch(this, "%s 不能是 null，没有就不写", field);
                }
            }
            try (JsonParser copy = tree.traverse(in.getCodec())) {
                copy.nextToken();
                return super.deserialize(copy, context);
            }
        }
    }

    /** 1e400 这样超出双精度范围的数，Jackson 默认读成无穷大，这里改成报错。 */
    private static final class FiniteParser extends JsonParserDelegate {

        FiniteParser(JsonParser in) {
            super(in);
        }

        @Override
        public JsonToken nextToken() throws IOException {
            JsonToken token = super.nextToken();
            if (token != null && token.isNumeric() && !Double.isFinite(getDoubleValue())) {
                throw new JsonParseException(this, "数字超出了双精度浮点数的范围");
            }
            return token;
        }
    }

    /** Jackson 默认把 NaN 和无穷大写成字符串 "NaN"、"Infinity"，这里改成报错；超出双精度范围的大数也不写。 */
    private static final class FiniteNumbers extends JsonGeneratorDelegate {

        FiniteNumbers(JsonGenerator out) {
            super(out, false);
        }

        @Override
        public void writeNumber(double value) throws IOException {
            checkFinite(value);
            super.writeNumber(value);
        }

        @Override
        public void writeNumber(float value) throws IOException {
            checkFinite(value);
            super.writeNumber(value);
        }

        @Override
        public void writeNumber(BigInteger value) throws IOException {
            checkFinite(value.doubleValue());
            super.writeNumber(value);
        }

        @Override
        public void writeNumber(BigDecimal value) throws IOException {
            checkFinite(value.doubleValue());
            super.writeNumber(value);
        }

        private void checkFinite(double value) throws JsonGenerationException {
            if (!Double.isFinite(value)) {
                throw new JsonGenerationException("JSON 里写不了 " + value, this);
            }
        }
    }

    private static final class TimeSerializer extends StdScalarSerializer<Instant> {
        private static final long serialVersionUID = 1L;

        TimeSerializer() {
            super(Instant.class);
        }

        @Override
        public void serialize(Instant time, JsonGenerator out, SerializerProvider provider) throws IOException {
            out.writeString(formatTime(time));
        }
    }

    private static final class TimeDeserializer extends StdScalarDeserializer<Instant> {
        private static final long serialVersionUID = 1L;

        TimeDeserializer() {
            super(Instant.class);
        }

        @Override
        public Instant deserialize(JsonParser in, DeserializationContext context) throws IOException {
            String text = _parseString(in, context, this);
            try {
                return parseTime(text);
            } catch (RuntimeException e) {
                return (Instant) context.handleWeirdStringValue(Instant.class, text, "%s", e.getMessage());
            }
        }
    }
}
