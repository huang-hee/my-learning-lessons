package com.mll.lesson;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.stereotype.Component;

/** 按名字找工具。 */
// region registry
@Component
public class ToolRegistry {
    private final Map<String, Tool> tools = new TreeMap<>();

    public ToolRegistry(List<Tool> tools) {
        for (Tool tool : tools) this.tools.put(tool.name(), tool);
    }

    public Set<String> names() {
        return tools.keySet();
    }

    public Tool find(String name) {
        Tool tool = tools.get(name);
        if (tool == null) {
            throw new IllegalArgumentException("没有这个工具：" + name);
        }
        return tool;
    }
}
// endregion registry
