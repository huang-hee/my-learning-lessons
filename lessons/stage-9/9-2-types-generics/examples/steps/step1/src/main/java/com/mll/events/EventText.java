package com.mll.events;

import com.mll.events.RunEvent.MessageDelta;
import com.mll.events.RunEvent.RunCompleted;
import com.mll.events.RunEvent.RunFailed;
import com.mll.events.RunEvent.ToolRequested;

/** 把事件变成给人看的一行文字。 */
public final class EventText {
    private EventText() {}

    // region describe
    /** 每种事件一句说明。 */
    public static String describe(RunEvent event) {
        return switch (event) {
            case MessageDelta delta -> "文字：" + delta.text();
            case ToolRequested requested when requested.needsApproval() -> "等待批准：" + requested.tool();
            case ToolRequested requested ->
                    "调用工具：" + requested.tool() + "，" + requested.arguments().size() + " 个参数";
            case RunCompleted completed -> "完成：" + completed.output();
            case RunFailed(String runId, String code, String message) -> "失败：" + message + "（" + code + "）";
        };
    }
    // endregion describe
}
