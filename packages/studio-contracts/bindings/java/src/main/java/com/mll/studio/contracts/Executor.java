package com.mll.studio.contracts;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.PropertyNamingStrategies.SnakeCaseStrategy;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import com.mll.studio.contracts.Events.CancelReason;
import com.mll.studio.contracts.Events.LockedAsset;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 执行器协议的消息。没有写的可选字段是 null。 */
public final class Executor {

    private Executor() {
    }

    private static void checkExecutor(String id) {
        Check.required("executor_id", id);
        Check.format("executor_id", id, Format.EXECUTOR_ID);
    }

    private static void checkText(String field, String value) {
        Check.required(field, value);
        Check.notEmpty(field, value);
    }

    /** kinds 的每一项是完整的任务类型，或以 /* 结尾的前缀。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record ClaimRequest(String executorId, List<String> kinds, long maxTasks, long waitMs) {

        public ClaimRequest {
            checkExecutor(executorId);
            Check.required("kinds", kinds);
            kinds = Check.copy("kinds", kinds);
            Check.size("kinds", kinds, 1, 32);
            Check.each("kinds", kinds, Format.TOOL_SELECTOR);
            Check.range("max_tasks", maxTasks, 1, 16);
            Check.range("wait_ms", waitMs, 0, 30_000);
        }
    }

    public record ClaimResponse(List<Task> tasks) {

        public ClaimResponse {
            Check.required("tasks", tasks);
            tasks = Check.copy("tasks", tasks);
            Check.size("tasks", tasks, 0, 16);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record Task(
            String taskId,
            String runId,
            String node,
            String nodeType,
            long typeVersion,
            String kind,
            long attempt,
            long generation,
            String idempotencyKey,
            long leaseMs,
            Instant leaseExpiresAt,
            Instant deadlineAt,
            Map<String, JsonNode> params,
            Map<String, JsonNode> input,
            TaskContext context) {

        public Task {
            Check.required("task_id", taskId);
            Check.format("task_id", taskId, Format.TASK_ID);
            Check.required("run_id", runId);
            Check.format("run_id", runId, Format.RUN_ID);
            Check.required("node", node);
            Check.format("node", node, Format.NODE_PATH);
            Check.required("node_type", nodeType);
            Check.format("node_type", nodeType, Format.NODE_TYPE);
            Check.version("type_version", typeVersion);
            Check.required("kind", kind);
            Check.format("kind", kind, Format.TASK_KIND);
            Check.version("attempt", attempt);
            Check.version("generation", generation);
            Check.required("idempotency_key", idempotencyKey);
            Check.format("idempotency_key", idempotencyKey, Format.IDEMPOTENCY_KEY);
            Check.version("lease_ms", leaseMs);
            Check.required("lease_expires_at", leaseExpiresAt);
            Check.required("deadline_at", deadlineAt);
            Check.required("params", params);
            Check.entries(params, Check::literal);
            params = Check.copy("params", params);
            Check.required("input", input);
            input = Check.copy("input", input);
            Check.required("context", context);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record TaskContext(String workspaceId, long depth, List<LockedAsset> locked, String traceparent) {

        public TaskContext {
            checkText("workspace_id", workspaceId);
            Check.count("depth", depth);
            Check.required("locked", locked);
            locked = Check.copy("locked", locked);
            Events.checkTraceparent(traceparent);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record HeartbeatRequest(String executorId, long generation, Progress progress) {

        public HeartbeatRequest {
            checkExecutor(executorId);
            Check.version("generation", generation);
        }
    }

    public record Progress(String message) {

        public Progress {
            Check.required("message", message);
        }
    }

    /** cancel 为真时有 cancelReason。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record HeartbeatResponse(Instant leaseExpiresAt, boolean cancel, CancelReason cancelReason) {

        public HeartbeatResponse {
            Check.required("lease_expires_at", leaseExpiresAt);
            Check.that(cancel == (cancelReason != null), "cancel 为真时要有 cancel_reason，为假时不能有");
        }
    }

    /** childRunId 是智能体节点起的那次运行。 */
    @JsonNaming(SnakeCaseStrategy.class)
    public record CompleteRequest(
            String executorId, long generation, String port, Map<String, JsonNode> output, String childRunId) {

        public CompleteRequest {
            checkExecutor(executorId);
            Check.version("generation", generation);
            Check.required("port", port);
            Check.format("port", port, Format.NODE_ID);
            Check.required("output", output);
            output = Check.copy("output", output);
            Check.format("child_run_id", childRunId, Format.RUN_ID);
        }
    }

    @JsonNaming(SnakeCaseStrategy.class)
    public record FailRequest(String executorId, long generation, TaskError error) {

        public FailRequest {
            checkExecutor(executorId);
            Check.version("generation", generation);
            Check.required("error", error);
        }
    }

    public record TaskError(String code, String message, boolean retryable, Map<String, JsonNode> details) {

        public TaskError {
            checkText("code", code);
            Check.required("message", message);
            details = Check.copy("details", details);
        }
    }

    /** accepted 总是 true。 */
    public record AcceptedResponse(boolean accepted) {

        public AcceptedResponse {
            Check.yes("accepted", accepted);
        }
    }

    /** 各个内部接口的错误响应。 */
    public record ErrorResponse(ErrorBody error) {

        public ErrorResponse {
            Check.required("error", error);
        }
    }

    /** 读到不认识的错误码照常收下。 */
    public record ErrorBody(String code, String message, Map<String, JsonNode> details) {

        public ErrorBody {
            checkText("code", code);
            Check.required("message", message);
            details = Check.copy("details", details);
        }
    }
}
