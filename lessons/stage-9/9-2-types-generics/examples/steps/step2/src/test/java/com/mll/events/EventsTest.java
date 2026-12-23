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

    // region test-events
    @Test
    void approvalIsShownFirst() {
        ToolName saveNote = new ToolName("save_note");
        assertEquals("等待批准：save_note", EventText.describe(new ToolRequested("run_1", saveNote, Map.of(), true)));
        assertEquals("调用工具：save_note，0 个参数", EventText.describe(new ToolRequested("run_1", saveNote, Map.of(), false)));
    }

    @Test
    void argumentsAreCopied() {
        Map<String, String> arguments = new HashMap<>(Map.of("title", "差旅"));
        ToolRequested requested = new ToolRequested("run_1", new ToolName("save_note"), arguments, false);
        arguments.clear();
        assertEquals("差旅", requested.arguments().get("title"));
        assertThrows(NullPointerException.class, () -> new RunCompleted("run_1", null));
    }
    // endregion test-events

    // region test-tool-name
    @Test
    void toolNameIgnoresCase() {
        Set<ToolName> tools = new HashSet<>();
        tools.add(new ToolName("save_note"));
        tools.add(new ToolName("Save_Note"));
        assertEquals(1, tools.size());
    }
    // endregion test-tool-name
}
