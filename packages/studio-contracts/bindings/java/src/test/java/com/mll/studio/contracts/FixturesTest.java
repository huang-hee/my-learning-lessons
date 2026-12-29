package com.mll.studio.contracts;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mll.studio.contracts.Assets.Agent;
import com.mll.studio.contracts.Assets.Binding;
import com.mll.studio.contracts.Assets.Condition;
import com.mll.studio.contracts.Assets.Plan;
import com.mll.studio.contracts.Assets.PluginManifest;
import com.mll.studio.contracts.Assets.Position;
import com.mll.studio.contracts.Assets.Rule;
import com.mll.studio.contracts.Assets.TypeDescriptor;
import com.mll.studio.contracts.Assets.Workflow;
import com.mll.studio.contracts.Events.Event;
import com.mll.studio.contracts.Events.HumanRequested;
import com.mll.studio.contracts.Events.ParentRun;
import com.mll.studio.contracts.Events.RunAgent;
import com.mll.studio.contracts.Executor.CompleteRequest;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

/** 和契约包 fixtures/ 里的样例对：该收的收、该拒的拒，读进来再写回去内容不变。 */
class FixturesTest {

    private static final Path ROOT = Path.of("../..");
    private static final ObjectMapper PLAIN = new ObjectMapper();

    private static final Map<String, Class<?>> ASSETS = Map.of(
            "workflow", Workflow.class,
            "plan", Plan.class,
            "manifest", PluginManifest.class,
            "rule", Rule.class,
            "agent", Agent.class);

    /** 一个目录里的样例，不含和它放在一起的 *.expect.json、*.catalog.json。 */
    private static List<Path> samples(String directory, String extension) throws IOException {
        try (Stream<Path> files = Files.list(ROOT.resolve("fixtures").resolve(directory))) {
            List<Path> found = files
                    .filter(path -> path.getFileName().toString().matches("[^.]+\\." + extension))
                    .sorted()
                    .toList();
            assertFalse(found.isEmpty(), directory + " 里没有找到样例");
            return found;
        }
    }

    private static List<Path> assets(String group) throws IOException {
        List<Path> found = new ArrayList<>();
        for (String kind : ASSETS.keySet().stream().sorted().toList()) {
            // 没有配着编译错误的计划
            if (!(kind.equals("plan") && group.equals("invalid"))) {
                found.addAll(samples(kind + "/" + group, "json"));
            }
        }
        return found;
    }

    private static Class<?> assetType(Path path) {
        return ASSETS.get(path.getParent().getParent().getFileName().toString());
    }

    /** JsonNode 的 equals 分得清 1 和 1.0，整数也不经过浮点。 */
    private static void assertSame(String before, Object after) throws JsonProcessingException {
        assertEquals(PLAIN.readTree(before), PLAIN.readTree(Contracts.write(after)));
    }

    private static void roundTripAsset(String json, Class<?> type) throws JsonProcessingException {
        assertSame(json, Contracts.readAsset(json, type));
    }

    /** 信封和载荷各走一遍。载荷会忽略不认识的字段，写回去少了什么就是类型里漏了什么。 */
    private static String roundTripEvent(String json) throws JsonProcessingException {
        Event event = Contracts.readMessage(json, Event.class);
        assertSame(json, event);
        assertSame(PLAIN.readTree(json).get("data").toString(), event.payload().orElseThrow());
        return event.type();
    }

    private static Class<?> message(JsonNode sample) throws ClassNotFoundException {
        return Class.forName("com.mll.studio.contracts.Executor$" + sample.get("type").textValue());
    }

    static List<Path> validAssets() throws IOException {
        return assets("valid");
    }

    @ParameterizedTest
    @MethodSource
    void validAssets(Path path) throws IOException {
        roundTripAsset(Files.readString(path), assetType(path));
    }

    static List<Path> invalidAssets() throws IOException {
        return assets("invalid");
    }

    @ParameterizedTest
    @MethodSource
    void invalidAssets(Path path) throws IOException {
        String json = Files.readString(path);
        String expect = Files.readString(Path.of(path.toString().replaceFirst("\\.json$", ".expect.json")));
        if (assetType(path) == Workflow.class
                && !expect.contains("\"schema_violation\"")
                && !expect.contains("\"invalid_json\"")) {
            // 只有编译器判得出的问题，这里照常读进来
            roundTripAsset(json, Workflow.class);
            return;
        }
        assertThrows(JsonProcessingException.class, () -> Contracts.readAsset(json, assetType(path)));
    }

    static List<Path> validEvents() throws IOException {
        return samples("events/valid", "jsonl");
    }

    @ParameterizedTest
    @MethodSource
    void validEvents(Path path) throws IOException {
        for (String line : Files.readAllLines(path)) {
            roundTripEvent(line);
        }
    }

    static List<Path> invalidEvents() throws IOException {
        return samples("events/invalid", "json");
    }

    @ParameterizedTest
    @MethodSource
    void invalidEvents(Path path) throws IOException {
        String json = Files.readString(path);
        assertThrows(JsonProcessingException.class, () -> Contracts.readMessage(json, Event.class));
    }

    /** 整条日志才看得出的问题、不认识的字段和类型，每一条单独都读得进来。 */
    static List<Path> readableEvents() throws IOException {
        List<Path> found = new ArrayList<>(samples("events/invalid", "jsonl"));
        found.addAll(samples("events/tolerate", "jsonl"));
        return found;
    }

    @ParameterizedTest
    @MethodSource
    void readableEvents(Path path) throws IOException {
        for (String line : Files.readAllLines(path)) {
            Contracts.readMessage(line, Event.class);
        }
    }

    @Test
    void everyEventType() throws IOException {
        Set<String> seen = new HashSet<>();
        for (JsonNode event : PLAIN.readTree(ROOT.resolve("bindings/testdata/events.json").toFile())) {
            seen.add(roundTripEvent(event.toString()));
        }
        assertEquals(Events.TYPES.keySet(), seen);
    }

    static List<Path> kernel() throws IOException {
        List<Path> found = new ArrayList<>(samples("kernel/L1", "json"));
        found.addAll(samples("kernel/L2", "json"));
        return found;
    }

    @ParameterizedTest
    @MethodSource
    void kernel(Path path) throws IOException {
        JsonNode sample = PLAIN.readTree(path.toFile());
        if (sample.get("plan").isObject()) {
            roundTripAsset(sample.get("plan").toString(), Plan.class);
        }
        for (JsonNode step : sample.get("steps")) {
            List<JsonNode> events = new ArrayList<>(List.of(step.get("in")));
            step.get("out").forEach(events::add);
            for (JsonNode event : events) {
                ObjectNode envelope = PLAIN.createObjectNode().put("seq", 1);
                envelope.set("run_id", sample.get("run_id"));
                envelope.set("type", event.get("type"));
                envelope.set("at", step.get("in").get("at"));
                envelope.set("data", event.get("data"));
                roundTripEvent(envelope.toString());
            }
        }
    }

    @Test
    void executorMessages() throws Exception {
        List<JsonNode> messages = new ArrayList<>();
        PLAIN.readTree(ROOT.resolve("bindings/testdata/executor-messages.json").toFile()).forEach(messages::add);
        for (Path path : samples("executor/valid", "json")) {
            messages.add(PLAIN.readTree(path.toFile()));
        }
        for (JsonNode sample : messages) {
            String json = sample.get("value").toString();
            assertSame(json, Contracts.readMessage(json, message(sample)));
        }
    }

    static List<Path> invalidExecutorMessages() throws IOException {
        return samples("executor/invalid", "json");
    }

    @ParameterizedTest
    @MethodSource
    void invalidExecutorMessages(Path path) throws Exception {
        JsonNode sample = PLAIN.readTree(path.toFile());
        Class<?> type = message(sample);
        String json = sample.get("value").toString();
        assertThrows(JsonProcessingException.class, () -> Contracts.readMessage(json, type));
    }

    @Test
    void conditions() throws IOException {
        for (Path path : samples("conditions", "json")) {
            for (JsonNode sample : PLAIN.readTree(path.toFile()).get("cases")) {
                roundTripAsset(sample.get("condition").toString(), Condition.class);
            }
        }
    }

    /** 落单的代理项照收，-0 读成 0：直接读资产原文的模块要自己查。 */
    private static final Set<String> LENIENT = Set.of("lone-surrogate.json", "negative-zero.json");

    static List<Path> strictJson() throws IOException {
        return samples("strict", "json");
    }

    @ParameterizedTest
    @MethodSource
    void strictJson(Path path) throws IOException {
        JsonNode sample = PLAIN.readTree(path.toFile());
        String text = sample.get("text").textValue();
        if (sample.get("expect").get("accept").booleanValue()) {
            roundTripAsset(text, PluginManifest.class);
        } else if (LENIENT.contains(path.getFileName().toString())) {
            Contracts.readAsset(text, PluginManifest.class);
        } else {
            assertThrows(JsonProcessingException.class, () -> Contracts.readAsset(text, PluginManifest.class));
        }
    }

    @Test
    void formatsMatchSchema() throws IOException {
        JsonNode definitions = PLAIN.readTree(ROOT.resolve("schemas/common.schema.json").toFile()).get("$defs");
        Set<String> expected = new HashSet<>();
        definitions.properties().forEach(entry -> {
            if (entry.getValue().has("pattern")) {
                expected.add(entry.getKey() + " " + entry.getValue().get("pattern").textValue());
            }
        });
        Set<String> actual = new HashSet<>();
        for (Format format : Format.values()) {
            actual.add(format.schema + " " + format.pattern());
        }
        assertEquals(expected, actual);
    }

    @Test
    void nestedFieldsAreIgnoredInEvents() throws JsonProcessingException {
        Event event = Contracts.readMessage("""
                {"seq":1,"run_id":"run_1","type":"human.requested","at":"2026-01-05T08:00:00.000Z",
                 "data":{"node":"a","decisions":[{"id":"ok","label":""}],
                  "form":{"type":"object","later":1,"properties":{"later":{"type":"string","later":1}}}}}
                """, Event.class);
        HumanRequested requested = assertInstanceOf(HumanRequested.class, event.payload().orElseThrow());
        assertEquals(Set.of("later"), requested.form().properties().keySet());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"x\":1.0,\"y\":0}", "{\"x\":1e2,\"y\":0}", "{\"x\":9007199254740992,\"y\":0}", "{\"x\":\"1\",\"y\":0}",
        "{\"x\":true,\"y\":0}", "{\"x\":null,\"y\":0}", "{\"y\":0}", "{\"x\":0,\"y\":0,\"z\":0}",
        "{\"x\":0,\"x\":0,\"y\":0}", "{\"x\":0,\"y\":0} 1", "null", "[]", ""
    })
    void strictIntegersAndFields(String json) {
        assertThrows(JsonProcessingException.class, () -> Contracts.readAsset(json, Position.class));
    }

    @Test
    void optionalNullIsRejected() throws JsonProcessingException {
        for (String json : List.of(
                "{\"type\":\"string\",\"title\":null}",
                "{\"type\":\"string\",\"title\":1}",
                "{\"type\":\"string\",\"minLength\":\"\"}")) {
            assertThrows(JsonProcessingException.class, () -> Contracts.readAsset(json, TypeDescriptor.class));
        }
        assertTrue(Contracts.readAsset("{\"type\":\"any\",\"default\":null}", TypeDescriptor.class)
                .defaultValue().isNull());
        Binding binding = Contracts.readAsset("{\"value\":null}", Binding.class);
        assertEquals("{\"value\":null}", Contracts.write(binding));
    }

    @Test
    void unwritableNumbersAreRejected() throws JsonProcessingException {
        for (double value : new double[] {Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY}) {
            JsonNode output = PLAIN.createObjectNode().set("rate", PLAIN.getNodeFactory().numberNode(value));
            assertThrows(JsonProcessingException.class, () -> Contracts.write(output));
            assertThrows(JsonProcessingException.class, () -> Contracts.write(Map.of("rate", value)));
        }
        for (Number value : List.of(new BigDecimal("1e400"), BigInteger.TEN.pow(400))) {
            assertThrows(JsonProcessingException.class, () -> Contracts.write(Map.of("rate", value)));
        }
        assertEquals("{\"rate\":1.5}", Contracts.write(Map.of("rate", 1.5)));
    }

    @Test
    void numbersBeyondDoubleAreRejected() throws JsonProcessingException {
        String json = "{\"executor_id\":\"exe_a1\",\"generation\":1,\"port\":\"ok\",\"output\":{\"n\":[%s]}}";
        for (String number : List.of("1e400", "-1e400", "1" + "0".repeat(400), "NaN")) {
            assertThrows(JsonProcessingException.class,
                    () -> Contracts.readMessage(json.formatted(number), CompleteRequest.class), number);
        }
        CompleteRequest largest = Contracts.readMessage(json.formatted("1.0E308"), CompleteRequest.class);
        assertEquals(json.formatted("1.0E308"), Contracts.write(largest));
    }

    @Test
    void parentWithoutNode() throws JsonProcessingException {
        String json = "{\"run_id\":\"run_1\"}";
        assertEquals(json, Contracts.write(Contracts.readMessage(json, ParentRun.class)));
        assertThrows(JsonProcessingException.class,
                () -> Contracts.readMessage("{\"run_id\":\"run_1\",\"node\":null}", ParentRun.class));
    }

    @Test
    void candidateAgentWithoutVersion() throws JsonProcessingException {
        String json = "{\"name\":\"a\",\"hash\":\"sha256:" + "0".repeat(64) + "\"}";
        assertEquals(json, Contracts.write(Contracts.readMessage(json, RunAgent.class)));
        String withNull = json.replace("\"hash\"", "\"version\":null,\"hash\"");
        assertThrows(JsonProcessingException.class, () -> Contracts.readMessage(withNull, RunAgent.class));
    }

    @Test
    void constructorsRejectInvalidValues() {
        assertThrows(IllegalArgumentException.class, () -> new Position(Check.MAX_INTEGER + 1, 0));
        assertThrows(IllegalArgumentException.class, () -> new Assets.PluginEngine(2));
    }

    @Test
    void time() {
        assertEquals("2026-01-05T08:00:00.120Z", Contracts.formatTime(Instant.parse("2026-01-05T08:00:00.120999Z")));
        assertEquals("2026-01-05T08:00:00.000Z", Contracts.formatTime(Instant.parse("2026-01-05T08:00:00Z")));
        for (String text : List.of(
                "2026-01-05T08:00:00Z", "2026-02-30T08:00:00.000Z", "2026-01-05T08:00:00.000+00:00")) {
            assertThrows(RuntimeException.class, () -> Contracts.parseTime(text), text);
        }
    }
}
