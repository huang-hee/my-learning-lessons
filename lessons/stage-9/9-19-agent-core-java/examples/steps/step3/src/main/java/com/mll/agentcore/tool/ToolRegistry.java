package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.store.Json;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** 全部工具。Spring 把容器里所有 Tool 类型的 Bean 收集成一个 List 注入进来。 */
@Component
public class ToolRegistry {

    private final Map<String, Tool> tools;
    private final List<Definition> definitions;

    /** 发给模型的工具定义，格式与 OpenAI Chat Completions 一致。 */
    public record Definition(String type, FunctionSpec function) {}

    public record FunctionSpec(String name, String description, JsonNode parameters) {}

    public ToolRegistry(List<Tool> tools, Json json) {
        this.tools = tools.stream().collect(Collectors.toMap(Tool::name, Function.identity()));
        this.definitions = tools.stream()
                .map(tool -> new Definition("function", new FunctionSpec(
                        tool.name(),
                        tool.description(),
                        json.read(tool.parameters(), JsonNode.class))))
                .toList();
    }

    public Optional<Tool> find(String name) {
        return Optional.ofNullable(tools.get(name));
    }

    public List<Definition> definitions() {
        return definitions;
    }
}
