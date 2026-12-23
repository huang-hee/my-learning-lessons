package com.mll.events;

import java.util.Map;
import java.util.Objects;

// region events
/** 任务执行中发生的一件事。只有下面四种，写在同一个文件里。 */
public sealed interface RunEvent {
    /** 属于哪个任务。 */
    String runId();

    record MessageDelta(String runId, String text) implements RunEvent {
        public MessageDelta {
            Objects.requireNonNull(runId, "runId");
            Objects.requireNonNull(text, "text");
        }
    }

    record ToolRequested(String runId, ToolName tool, Map<String, String> arguments, boolean needsApproval)
            implements RunEvent {
        public ToolRequested {
            Objects.requireNonNull(runId, "runId");
            Objects.requireNonNull(tool, "tool");
            arguments = Map.copyOf(arguments);
        }
    }

    record RunCompleted(String runId, String output) implements RunEvent {
        public RunCompleted {
            Objects.requireNonNull(runId, "runId");
            Objects.requireNonNull(output, "output");
        }
    }

    record RunFailed(String runId, String code, String message) implements RunEvent {
        public RunFailed {
            Objects.requireNonNull(runId, "runId");
            Objects.requireNonNull(code, "code");
            Objects.requireNonNull(message, "message");
        }
    }
}
// endregion events
