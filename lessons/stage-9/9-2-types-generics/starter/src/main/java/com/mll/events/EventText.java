package com.mll.events;

import com.mll.events.RunEvent.MessageDelta;
import com.mll.events.RunEvent.RunCompleted;
import com.mll.events.RunEvent.RunFailed;
import com.mll.events.RunEvent.ToolRequested;

/** 把事件变成给人看的一行文字。 */
public final class EventText {
    private EventText() {}

    /** 每种事件一句说明。 */
    public static String describe(RunEvent event) {
        return "";
    }
}
