package com.mll.events;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.mll.events.RunEvent.MessageDelta;
import com.mll.events.RunEvent.RunCompleted;
import com.mll.events.RunEvent.RunFailed;
import com.mll.events.RunEvent.ToolRequested;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class EventsTest {
    @Test
    void describesFailure() {
        RunEvent event = new RunFailed("run_1", "llm_timeout", "模型没有响应");
        assertEquals("失败：模型没有响应（llm_timeout）", EventText.describe(event));
    }
}
