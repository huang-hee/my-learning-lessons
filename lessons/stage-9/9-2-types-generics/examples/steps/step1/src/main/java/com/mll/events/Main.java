package com.mll.events;

import com.mll.events.RunEvent.MessageDelta;
import com.mll.events.RunEvent.RunCompleted;
import com.mll.events.RunEvent.RunFailed;
import com.mll.events.RunEvent.ToolRequested;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 用一组事件试用这个模型。这个文件不用改。 */
public final class Main {
    private Main() {}

    public static void main(String[] args) {
        List<RunEvent> events = List.of(
                new MessageDelta("run_1", "我先查一下制度。"),
                new ToolRequested("run_1", new ToolName("calculator"), Map.of("expression", "600*2"), false),
                new ToolRequested("run_1", new ToolName("save_note"), Map.of("title", "差旅标准"), true),
                new RunCompleted("run_1", "两晚最多 1200 元"),
                new RunFailed("run_2", "llm_timeout", "模型没有响应"));

        System.out.println("① 每种事件一句说明");
        for (RunEvent event : events) {
            System.out.println(EventText.describe(event));
        }

        System.out.println("② 用到的工具");
        Set<ToolName> tools = new HashSet<>(List.of(new ToolName("save_note")));
        tools.add(new ToolName("Save_Note"));
        System.out.println(tools.size() + " 个");

        System.out.println("③ 只看工具调用");
        System.out.println(EventLog.select(events, ToolRequested.class).size() + " 次");

        System.out.println("④ 失败时通知");
        EventBus bus = new EventBus();
        bus.on(RunFailed.class, failed -> System.out.println("告警：" + failed));
        events.forEach(bus::publish);
    }
}
