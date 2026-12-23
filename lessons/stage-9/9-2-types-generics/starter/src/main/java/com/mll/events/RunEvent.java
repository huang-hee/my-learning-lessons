package com.mll.events;

import java.util.Map;

/** 任务执行中发生的一件事。只有下面四种，写在同一个文件里。 */
public interface RunEvent {
    /** 属于哪个任务。 */
    String runId();

    record MessageDelta(String runId, String text) implements RunEvent {}

    record ToolRequested(String runId, ToolName tool, Map<String, String> arguments, boolean needsApproval)
            implements RunEvent {}

    record RunCompleted(String runId, String output) implements RunEvent {}

    record RunFailed(String runId, String code, String message) implements RunEvent {}
}
