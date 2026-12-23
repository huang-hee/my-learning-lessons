package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;

// region 工具
/** 模型可以调用的一个工具。新增工具只要写一个实现类并标上 @Component。 */
public interface Tool {

    String name();

    String description();

    /** 参数的 JSON Schema 原文，原样发给模型。 */
    String parameters();

    boolean needsApproval();

    /** 不合法的字段名，全部合法时返回空列表。 */
    List<String> invalidFields(JsonNode arguments);

    /**
     * 执行工具，参数已经通过 invalidFields。在单独的虚拟线程里运行，
     * 超时或任务被取消时这个线程会被中断，阻塞调用会抛 InterruptedException。
     */
    ToolResult execute(JsonNode arguments, ToolContext context) throws Exception;

    /** 谁的哪个任务在调用。 */
    record ToolContext(String owner, String runId) {}

    /**
     * 工具的结果。工具不自己写库，而是把要写的内容放进 persist：
     * 它和 tool.completed、tool 消息在同一个事务里执行，任务已经结束时就不会执行。
     */
    record ToolResult(Object value, Runnable persist) {

        public ToolResult(Object value) {
            this(value, () -> {});
        }
    }
}
// endregion 工具
