package com.mll.studio.contracts;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.PropertyNamingStrategies.SnakeCaseStrategy;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import com.mll.studio.contracts.Assets.GuardEffect;
import com.mll.studio.contracts.Assets.Scope;
import com.mll.studio.contracts.Assets.TypeDescriptor;
import com.mll.studio.contracts.Assets.TypeName;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/** 运行事件：信封 {@link Event} 和各种事件的载荷。没有写的可选字段是 null。 */
public final class Events {

    private static final Pattern MESSAGE_ID = Pattern.compile("msg_[A-Za-z0-9_-]+");
    private static final Pattern CALL_ID = Pattern.compile("call_[A-Za-z0-9_-]+");
    private static final Pattern TRACEPARENT =
            Pattern.compile("[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}");
    private static final Pattern WORD = Pattern.compile("[a-z][a-z_]*");

    /** 认识的事件类型 → 载荷的类型。 */
    public static final Map<String, Class<? extends Data>> TYPES = types();

    private Events() {
    }

    private static Map<String, Class<? extends Data>> types() {
        Map<String, Class<? extends Data>> types = new LinkedHashMap<>();
        types.put("run.started", RunStarted.class);
        types.put("node.scheduled", NodeScheduled.class);
        types.put("node.started", NodeStarted.class);
        types.put("node.completed", NodeCompleted.class);
        types.put("node.failed", NodeFailed.class);
        types.put("node.skipped", NodeSkipped.class);
        types.put("node.cancelled", NodeCancelled.class);
        types.put("node.lease_expired", NodeLeaseExpired.class);
        types.put("node.child_started", NodeChildStarted.class);
        types.put("iteration.started", IterationStarted.class);
        types.put("iteration.completed", IterationCompleted.class);
        types.put("human.requested", HumanRequested.class);
        types.put("human.resolved", HumanResolved.class);
        types.put("timer.set", TimerSet.class);
        types.put("timer.fired", TimerFired.class);
        types.put("timer.cancelled", TimerCancelled.class);
        types.put("run.cancel_requested", RunCancelRequested.class);
        types.put("run.completed", RunCompleted.class);
        types.put("run.failed", RunFailed.class);
        types.put("run.cancelled", RunCancelled.class);
        types.put("message.delta", MessageDelta.class);
        types.put("message.completed", MessageCompleted.class);
        types.put("tool.requested", ToolRequested.class);
        types.put("tool.approval_required", ToolApprovalRequired.class);
        types.put("tool.approval_resolved", ToolApprovalResolved.class);
        types.put("tool.completed", ToolCompleted.class);
        types.put("tool.failed", ToolFailed.class);
        types.put("context.assembled", ContextAssembled.class);
        types.put("guard.decided", GuardDecided.class);
        types.put("skill.loaded", SkillLoaded.class);
        return Collections.unmodifiableMap(types);
    }

    /** data 留着原文，用 payload() 取成对应的类型。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record Event(long seq, String runId, String type, Instant at, Map<String, JsonNode> data) {

        private static final Pattern TYPE = Pattern.compile("[a-z]+(\\.[a-z_]+)+");

        public Event {
            Check.version("seq", seq);
            checkRunId("run_id", runId);
            Check.required("type", type);
            Check.format("type", type, TYPE);
            Check.required("at", at);
            Check.required("data", data);
            data = Check.copy("data", data);
            payload(type, data);
        }

        /** 这条事件的载荷，不认识的事件类型是空的。 */
        public Optional<Data> payload() {
            return payload(type, data);
        }

        private static Optional<Data> payload(String type, Map<String, JsonNode> data) {
            Class<? extends Data> known = TYPES.get(type);
            if (known == null) {
                return Optional.empty();
            }
            try {
                return Optional.of(Contracts.readPayload(data, known));
            } catch (JsonProcessingException e) {
                throw new IllegalArgumentException("data 不合规：" + e.getOriginalMessage(), e);
            }
        }
    }

    /** 一种事件的载荷。 */
    public sealed interface Data {
    }

    private static void checkRunId(String field, String value) {
        Check.required(field, value);
        Check.format(field, value, Format.RUN_ID);
    }

    private static void checkNode(String path) {
        Check.required("node", path);
        Check.format("node", path, Format.NODE_PATH);
    }

    private static void checkAsset(String name, String hash) {
        Check.required("name", name);
        Check.format("name", name, Format.ASSET_NAME);
        Check.required("hash", hash);
        Check.format("hash", hash, Format.HASH);
    }

    private static void checkCallId(String value) {
        Check.required("call_id", value);
        Check.format("call_id", value, CALL_ID);
    }

    private static void checkMessageId(String value) {
        Check.required("message_id", value);
        Check.format("message_id", value, MESSAGE_ID);
    }

    private static void checkTimerId(String value) {
        Check.required("timer_id", value);
        Check.format("timer_id", value, Format.TIMER_ID);
    }

    private static void checkText(String field, String value) {
        Check.required(field, value);
        Check.notEmpty(field, value);
    }

    static void checkTraceparent(String value) {
        Check.format("traceparent", value, TRACEPARENT);
    }

    public enum RunKind {
        @JsonProperty("workflow") WORKFLOW,
        @JsonProperty("agent") AGENT
    }

    /**
     * kind 是 workflow 时有 definition 和 inputs（或 inputsRef），是 agent 时有 agent。
     * 引擎受理的运行一定有 workspaceId；depth 对最外层的运行是 0。
     */
    @JsonNaming(SnakeCaseStrategy.class)
    public record RunStarted(
            RunKind kind,
            long eventSchema,
            String planHash,
            RunDefinition definition,
            RunAgent agent,
            List<LockedAsset> locked,
            String workspaceId,
            String traceparent,
            Map<String, JsonNode> inputs,
            String inputsRef,
            ParentRun parent,
            long depth,
            List<Ancestor> ancestry,
            DerivedFrom derivedFrom) implements Data {

        public RunStarted {
            Check.required("kind", kind);
            Check.range("event_schema", eventSchema, 1, 1);
            Check.format("plan_hash", planHash, Format.HASH);
            Check.required("locked", locked);
            locked = Check.copy("locked", locked);
            Check.notEmpty("workspace_id", workspaceId);
            checkTraceparent(traceparent);
            inputs = Check.copy("inputs", inputs);
            Check.format("inputs_ref", inputsRef, Format.BLOB_REF);
            Check.count("depth", depth);
            ancestry = Check.copy("ancestry", ancestry);
            if (kind == RunKind.AGENT) {
                Check.required("agent", agent);
            } else {
                Check.required("definition", definition);
                Check.exactlyOne("inputs、inputs_ref", inputs, inputsRef);
            }
        }
    }

    public record RunDefinition(String name, Long version, String hash) {

        public RunDefinition {
            checkAsset(name, hash);
            Check.version("version", version);
        }
    }

    /** version 只有发布时评测跑的候选不写，它还不是版本。 */
    public record RunAgent(String name, Long version, String hash) {

        public RunAgent {
            checkAsset(name, hash);
            Check.version("version", version);
        }
    }

    public enum AssetKind {
        @JsonProperty("workflow") WORKFLOW,
        @JsonProperty("agent") AGENT,
        @JsonProperty("rule") RULE,
        @JsonProperty("skill") SKILL,
        @JsonProperty("plugin") PLUGIN
    }

    /** 运行用到的一份资产的确切版本。version 对插件是 "1.2.0" 这样的字符串，其余是整数。 */
    public record LockedAsset(AssetKind kind, String name, JsonNode version, String hash) {

        public LockedAsset {
            Check.required("kind", kind);
            checkText("name", name);
            Check.required("version", version);
            if (kind == AssetKind.PLUGIN) {
                Check.that(version.isTextual(), "插件的 version 是字符串");
                Check.format("version", version.textValue(), Format.SEM_VER);
            } else {
                Check.that(version.isIntegralNumber() && version.canConvertToLong(), "version 是整数");
                Check.version("version", version.longValue());
            }
            Check.required("hash", hash);
            Check.format("hash", hash, Format.HASH);
        }
    }

    /** 上级是智能体运行时没有 node。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ParentRun(String runId, String node) {

        public ParentRun {
            checkRunId("run_id", runId);
            Check.format("node", node, Format.NODE_PATH);
        }
    }

    public record Ancestor(RunKind kind, String name) {

        public Ancestor {
            Check.required("kind", kind);
            Check.required("name", name);
            Check.format("name", name, Format.ASSET_NAME);
        }
    }

    /** 局部运行沿用哪次运行的哪些节点。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record DerivedFrom(String runId, List<String> pinned) {

        public DerivedFrom {
            checkRunId("run_id", runId);
            Check.required("pinned", pinned);
            pinned = Check.copy("pinned", pinned);
            Check.unique("pinned", pinned);
            Check.each("pinned", pinned, Format.NODE_PATH);
        }
    }

    /** kind 要交给执行器的节点才有，itemCount 只有 core/foreach 有。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record NodeScheduled(
            String node, long attempt, String nodeType, String kind, String idempotencyKey, Long itemCount)
            implements Data {

        public NodeScheduled {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.required("node_type", nodeType);
            Check.format("node_type", nodeType, Format.NODE_TYPE);
            Check.format("kind", kind, Format.TASK_KIND);
            Check.required("idempotency_key", idempotencyKey);
            Check.format("idempotency_key", idempotencyKey, Format.IDEMPOTENCY_KEY);
            Check.count("item_count", itemCount);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record NodeStarted(String node, long attempt, long generation, String executor, String taskId)
            implements Data {

        public NodeStarted {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.version("generation", generation);
            Check.required("executor", executor);
            Check.format("executor", executor, Format.EXECUTOR_ID);
            Check.required("task_id", taskId);
            Check.format("task_id", taskId, Format.TASK_ID);
        }
    }

    /** output 和 outputRef 恰好有一个。pinned 是局部运行里沿用的旧结果。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record NodeCompleted(
            String node, long attempt, String port, Map<String, JsonNode> output, String outputRef, Boolean pinned)
            implements Data {

        public NodeCompleted {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.required("port", port);
            Check.format("port", port, Format.NODE_ID);
            output = Check.copy("output", output);
            Check.format("output_ref", outputRef, Format.BLOB_REF);
            Check.exactlyOne("output、output_ref", output, outputRef);
            Check.yes("pinned", pinned);
        }
    }

    public record NodeError(String code, String message, boolean retryable) {

        public NodeError {
            checkText("code", code);
            Check.required("message", message);
        }
    }

    /** willRetry 为真时一定有 retryAt。port 只会是 error，表示从 error 出口走。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record NodeFailed(
            String node, long attempt, NodeError error, boolean willRetry, Instant retryAt, String port)
            implements Data {

        public NodeFailed {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.required("error", error);
            Check.that(willRetry == (retryAt != null), "will_retry 为真时要有 retry_at，为假时不能有");
            Check.that(port == null || port.equals("error"), "port 只能是 error");
            Check.that(!willRetry || port == null, "will_retry 为真时不能有 port");
        }
    }

    /** reason 只会是 no_inbound_taken。 */
    public record NodeSkipped(String node, String reason) implements Data {

        public NodeSkipped {
            checkNode(node);
            Check.that("no_inbound_taken".equals(reason), "reason 只能是 no_inbound_taken");
        }
    }

    public enum CancelReason {
        @JsonProperty("run_cancelled") RUN_CANCELLED,
        @JsonProperty("run_failed") RUN_FAILED,
        @JsonProperty("iteration_stopped") ITERATION_STOPPED
    }

    public record NodeCancelled(String node, long attempt, CancelReason reason) implements Data {

        public NodeCancelled {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.required("reason", reason);
        }
    }

    public record NodeLeaseExpired(String node, long attempt, long generation) implements Data {

        public NodeLeaseExpired {
            checkNode(node);
            Check.version("attempt", attempt);
            Check.version("generation", generation);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record NodeChildStarted(String node, String childRunId, RunKind kind) implements Data {

        public NodeChildStarted {
            checkNode(node);
            checkRunId("child_run_id", childRunId);
            Check.required("kind", kind);
        }
    }

    public record IterationStarted(String node, long index) implements Data {

        public IterationStarted {
            checkNode(node);
            Check.count("index", index);
        }
    }

    public enum IterationStatus {
        @JsonProperty("ok") OK,
        @JsonProperty("failed") FAILED,
        @JsonProperty("dropped") DROPPED,
        @JsonProperty("cancelled") CANCELLED
    }

    public record IterationCompleted(String node, long index, IterationStatus status) implements Data {

        public IterationCompleted {
            checkNode(node);
            Check.count("index", index);
            Check.required("status", status);
        }
    }

    /** 节点没有输入时 input 和 inputRef 都没有。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record HumanRequested(
            String node,
            List<Decision> decisions,
            TypeDescriptor form,
            Map<String, JsonNode> input,
            String inputRef,
            Instant expiresAt) implements Data {

        public HumanRequested {
            checkNode(node);
            Check.required("decisions", decisions);
            decisions = Check.copy("decisions", decisions);
            Check.size("decisions", decisions, 1, 8);
            Check.that(form == null || form.type() == TypeName.OBJECT, "form 的顶层要是 object");
            input = Check.copy("input", input);
            Check.format("input_ref", inputRef, Format.BLOB_REF);
            Check.atMostOne("input、input_ref", input, inputRef);
        }
    }

    public record Decision(String id, String label) {

        public Decision {
            Check.required("id", id);
            Check.format("id", id, Format.NODE_ID);
            Check.required("label", label);
        }
    }

    public record HumanResolved(String node, String decision, String by, Map<String, JsonNode> payload)
            implements Data {

        public HumanResolved {
            checkNode(node);
            Check.required("decision", decision);
            Check.format("decision", decision, Format.NODE_ID);
            checkText("by", by);
            payload = Check.copy("payload", payload);
        }
    }

    public enum TimerPurpose {
        @JsonProperty("retry") RETRY,
        @JsonProperty("timeout") TIMEOUT,
        @JsonProperty("human_timeout") HUMAN_TIMEOUT,
        @JsonProperty("wait") WAIT
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record TimerSet(String timerId, String node, TimerPurpose purpose, Instant fireAt) implements Data {

        public TimerSet {
            checkTimerId(timerId);
            checkNode(node);
            Check.required("purpose", purpose);
            Check.required("fire_at", fireAt);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record TimerFired(String timerId) implements Data {

        public TimerFired {
            checkTimerId(timerId);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record TimerCancelled(String timerId) implements Data {

        public TimerCancelled {
            checkTimerId(timerId);
        }
    }

    public record RunCancelRequested(String by, String reason) implements Data {

        public RunCancelRequested {
            checkText("by", by);
        }
    }

    /**
     * 工作流运行写 outputs 或 outputsRef，智能体运行写 output。
     * truncated 是模型因为长度上限停下，只和 output 一起写。
     */
    @JsonNaming(SnakeCaseStrategy.class)
    public record RunCompleted(
            Map<String, JsonNode> outputs, String outputsRef, String output, Boolean truncated) implements Data {

        public RunCompleted {
            outputs = Check.copy("outputs", outputs);
            Check.format("outputs_ref", outputsRef, Format.BLOB_REF);
            Check.exactlyOne("outputs、outputs_ref、output", outputs, outputsRef, output);
            Check.yes("truncated", truncated);
            Check.that(truncated == null || output != null, "truncated 只能和 output 一起写");
        }
    }

    public record RunFailed(RunError error) implements Data {

        public RunFailed {
            Check.required("error", error);
        }
    }

    /** node 只有工作流运行会写，details 只有智能体运行会写。 */
    public record RunError(String code, String message, String node, Map<String, JsonNode> details) {

        public RunError {
            checkText("code", code);
            Check.required("message", message);
            Check.format("node", node, Format.NODE_PATH);
            details = Check.copy("details", details);
            Check.atMostOne("node、details", node, details);
        }
    }

    public record RunCancelled() implements Data {
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record MessageDelta(String messageId, String delta) implements Data {

        public MessageDelta {
            checkMessageId(messageId);
            checkText("delta", delta);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record MessageCompleted(String messageId, String content) implements Data {

        public MessageCompleted {
            checkMessageId(messageId);
            checkText("content", content);
        }
    }

    /** 模型给的参数不是合法 JSON 时 arguments 是 NullNode（写成 null），原文在 rawArguments。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ToolRequested(
            String callId, String name, @JsonSetter(nulls = Nulls.SET) JsonNode arguments, String rawArguments)
            implements Data {

        public ToolRequested {
            checkCallId(callId);
            Check.required("name", name);
            Check.required("arguments", arguments);
            Check.that(arguments.isObject() || arguments.isNull(), "arguments 是对象或 null");
            Check.that(arguments.isObject() || rawArguments != null, "arguments 是 null 时要有 raw_arguments");
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record ToolApprovalRequired(String callId, String name, Map<String, JsonNode> arguments)
            implements Data {

        public ToolApprovalRequired {
            checkCallId(callId);
            checkText("name", name);
            Check.required("arguments", arguments);
            arguments = Check.copy("arguments", arguments);
        }
    }

    public enum ApprovalDecision {
        @JsonProperty("approve") APPROVE,
        @JsonProperty("reject") REJECT
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record ToolApprovalResolved(String callId, ApprovalDecision decision, Map<String, JsonNode> arguments)
            implements Data {

        public ToolApprovalResolved {
            checkCallId(callId);
            Check.required("decision", decision);
            Check.required("arguments", arguments);
            arguments = Check.copy("arguments", arguments);
        }
    }

    /** result 可以是任意 JSON，工具返回 null 时是 NullNode。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ToolCompleted(String callId, @JsonSetter(nulls = Nulls.SET) JsonNode result) implements Data {

        public ToolCompleted {
            checkCallId(callId);
            Check.required("result", result);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record ToolFailed(String callId, ToolError error) implements Data {

        public ToolFailed {
            checkCallId(callId);
            Check.required("error", error);
        }
    }

    public record ToolError(String code, String message) {

        public ToolError {
            checkText("code", code);
            Check.required("message", message);
        }
    }

    /** 一步请求的上下文，segments 按发给模型的先后排。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ContextAssembled(long step, long budgetChars, List<ContextSegment> segments) implements Data {

        public ContextAssembled {
            Check.count("step", step);
            Check.count("budget_chars", budgetChars);
            Check.required("segments", segments);
            segments = Check.copy("segments", segments);
        }
    }

    /**
     * kind 不是枚举，不认识的照常列出来；chars 是这一段正文的码点数。
     * trimmed、overriddenBy、inactive 至多带一个，带了就是没进这次请求。
     */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ContextSegment(
            String kind,
            String source,
            Scope scope,
            Long version,
            String hash,
            long chars,
            Boolean pinned,
            Boolean trimmed,
            Scope overriddenBy,
            String inactive) {

        public ContextSegment {
            Check.required("kind", kind);
            Check.format("kind", kind, WORD);
            checkText("source", source);
            Check.version("version", version);
            Check.format("hash", hash, Format.HASH);
            Check.count("chars", chars);
            Check.yes("pinned", pinned);
            Check.yes("trimmed", trimmed);
            Check.that(overriddenBy != Scope.GLOBAL, "overridden_by 只能是 workspace 或 agent");
            Check.format("inactive", inactive, WORD);
            Check.atMostOne("trimmed、overridden_by、inactive", trimmed, overriddenBy, inactive);
        }
    }

    /** rule 是起作用的那条规则，没有规则命中时没有。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record GuardDecided(String callId, String tool, GuardEffect effect, DecidingRule rule) implements Data {

        public GuardDecided {
            checkCallId(callId);
            checkText("tool", tool);
            Check.required("effect", effect);
        }
    }

    public record DecidingRule(String name, long version, Scope scope) {

        public DecidingRule {
            Check.required("name", name);
            Check.format("name", name, Format.ASSET_NAME);
            Check.version("version", version);
            Check.required("scope", scope);
        }
    }

    public enum LoadedBy {
        @JsonProperty("model") MODEL,
        @JsonProperty("user") USER
    }

    /** layer 是 2 时加载的是正文，是 3 时是附带的文件。 */
    public record SkillLoaded(String name, long version, long layer, long chars, LoadedBy by) implements Data {

        public SkillLoaded {
            checkText("name", name);
            Check.version("version", version);
            Check.range("layer", layer, 2, 3);
            Check.count("chars", chars);
            Check.required("by", by);
        }
    }
}
