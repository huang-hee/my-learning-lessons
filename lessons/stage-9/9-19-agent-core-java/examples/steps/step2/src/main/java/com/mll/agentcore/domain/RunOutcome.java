package com.mll.agentcore.domain;

// region 任务的结局
/** 任务只有三种结局。sealed 让 switch 漏写一种时编译不过。 */
public sealed interface RunOutcome {

    /** truncated：模型因为长度上限停下，文字收全了但没写完。 */
    record Completed(String output, boolean truncated) implements RunOutcome {}

    record Failed(RunError error) implements RunOutcome {}

    record Cancelled() implements RunOutcome {}

    default RunStatus status() {
        return switch (this) {
            case Completed c -> RunStatus.COMPLETED;
            case Failed f -> RunStatus.FAILED;
            case Cancelled c -> RunStatus.CANCELLED;
        };
    }

    /** 这种结局对应的终态事件。 */
    default EventData event() {
        return switch (this) {
            case Completed c -> new EventData.RunCompleted(c.output(), c.truncated() ? true : null);
            case Failed f -> new EventData.RunFailed(f.error());
            case Cancelled c -> new EventData.RunCancelled();
        };
    }
}
// endregion 任务的结局
