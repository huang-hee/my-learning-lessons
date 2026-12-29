package com.mll.studio.contracts;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.fasterxml.jackson.annotation.Nulls;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * 资产正文：工作流定义、执行计划、插件清单、规则、智能体定义。
 *
 * <p>没有写的可选字段是 null。约束在构造函数里查，造不出不合规的值。
 */
public final class Assets {

    private static final int MAX_LAYER_NODES = 500;
    /** 连同容器内部的节点数。 */
    private static final int MAX_TOTAL_NODES = 2000;

    private Assets() {
    }

    // 类型描述、绑定、条件

    public enum TypeName {
        @JsonProperty("string") STRING,
        @JsonProperty("integer") INTEGER,
        @JsonProperty("boolean") BOOLEAN,
        @JsonProperty("object") OBJECT,
        @JsonProperty("array") ARRAY,
        @JsonProperty("any") ANY
    }

    /** 契约自己的类型描述，不是 JSON Schema。defaultValue 写了 null 时是 NullNode。 */
    public record TypeDescriptor(
            TypeName type,
            Map<String, TypeDescriptor> properties,
            List<String> required,
            TypeDescriptor items,
            @JsonProperty("enum") List<JsonNode> choices,
            @JsonProperty("default") @JsonSetter(nulls = Nulls.SET) JsonNode defaultValue,
            Long minimum,
            Long maximum,
            Long minLength,
            Long maxLength,
            String title,
            String description) {

        public TypeDescriptor {
            Check.required("type", type);
            properties = Check.copy("properties", properties);
            required = Check.copy("required", required);
            Check.unique("required", required);
            choices = Check.copy("enum", choices);
            Check.size("enum", choices, 1, Integer.MAX_VALUE);
            if (choices != null) {
                choices.forEach(choice -> Check.literal("enum", choice));
            }
            Check.literal("default", defaultValue);
            Check.integer("minimum", minimum);
            Check.integer("maximum", maximum);
            Check.count("minLength", minLength);
            Check.count("maxLength", maxLength);
        }
    }

    /** 字面值、引用、模板恰好写一种，defaultValue 只能和 ref 一起写。能引用哪些来源由外面的类型查。 */
    public record Binding(
            @JsonSetter(nulls = Nulls.SET) JsonNode value,
            String ref,
            @JsonProperty("default") @JsonSetter(nulls = Nulls.SET) JsonNode defaultValue,
            String template) {

        public Binding {
            Check.exactlyOne("value、ref、template", value, ref, template);
            Check.that(defaultValue == null || ref != null, "default 只能和 ref 一起写");
            Check.literal("value", value);
            Check.literal("default", defaultValue);
        }

        void checkRefs(Format allowed) {
            Check.format("ref", ref, allowed);
            // 从 {{ 到它后面最近的 }} 是一处占位，去掉两端的空格后要是一条引用路径
            for (int start = open(0); start >= 0; ) {
                int end = template.indexOf("}}", start + 2);
                Check.that(end >= 0, "模板里的 {{ 后面没有 }}");
                String path = template.substring(start + 2, end).replaceAll("^ +| +$", "");
                Check.that(allowed.matches(path), "模板里的 {{" + path + "}} 不是引用路径");
                start = open(end + 2);
            }
        }

        private int open(int from) {
            return template == null ? -1 : template.indexOf("{{", from);
        }
    }

    public enum Op {
        @JsonProperty("eq") EQ,
        @JsonProperty("ne") NE,
        @JsonProperty("gt") GT,
        @JsonProperty("ge") GE,
        @JsonProperty("lt") LT,
        @JsonProperty("le") LE,
        @JsonProperty("contains") CONTAINS,
        @JsonProperty("startsWith") STARTS_WITH,
        @JsonProperty("in") IN,
        @JsonProperty("exists") EXISTS,
        @JsonProperty("empty") EMPTY
    }

    /**
     * 比较（left、op、right）、all、any、not 恰好写一种。分支和循环的条件引用的来源和绑定相同，
     * 守卫规则的只有 args，两种不能混着写。
     */
    public record Condition(
            Binding left, Op op, Binding right, List<Condition> all, List<Condition> any, Condition not) {

        /** 最外面是第 1 层，all、any、not 里的条件各深一层。 */
        private static final int MAX_DEPTH = 8;

        public Condition {
            Check.exactlyOne("left、all、any、not", left, all, any, not);
            all = Check.copy("all", all);
            any = Check.copy("any", any);
            Check.size("all", all, 1, 16);
            Check.size("any", any, 1, 16);
            if (left == null) {
                Check.that(op == null && right == null, "op、right 只能和 left 一起写");
            } else if (op == Op.EXISTS || op == Op.EMPTY) {
                Check.that(left.ref() != null && left.defaultValue() == null && right == null,
                        "exists、empty 的左边要是不带 default 的引用，不写 right");
            } else {
                Check.required("op", op);
                Check.required("right", right);
            }
        }

        void checkRefs(Format allowed) {
            checkRefs(allowed, 1);
        }

        private void checkRefs(Format allowed, int depth) {
            Check.that(depth <= MAX_DEPTH, "条件最多套 " + MAX_DEPTH + " 层");
            if (left != null) {
                left.checkRefs(allowed);
            }
            if (right != null) {
                right.checkRefs(allowed);
            }
            for (List<Condition> inner : Arrays.asList(all, any)) {
                if (inner != null) {
                    inner.forEach(condition -> condition.checkRefs(allowed, depth + 1));
                }
            }
            if (not != null) {
                not.checkRefs(allowed, depth + 1);
            }
        }
    }

    private static Map<String, Binding> checkBindings(String field, Map<String, Binding> value) {
        Check.entries(value, (name, binding) -> {
            Check.required(field, binding);
            binding.checkRefs(Format.REF_PATH);
        });
        return Check.copy(field, value);
    }

    /** 流程和容器的输出，名字另有格式。 */
    private static Map<String, Binding> checkOutputs(String field, Map<String, Binding> value) {
        Check.entries(value, (name, binding) -> Check.format(field, name, Format.FIELD_NAME));
        return checkBindings(field, value);
    }

    private static Map<String, JsonNode> checkParams(Map<String, JsonNode> value) {
        Check.entries(value, Check::literal);
        return Check.copy("params", value);
    }

    private static void checkObject(String field, TypeDescriptor value) {
        Check.required(field, value);
        Check.that(value.type() == TypeName.OBJECT, field + " 的顶层要是 object");
    }

    // 工作流定义

    public record Workflow(
            long schemaVersion,
            String name,
            String title,
            String description,
            TypeDescriptor inputs,
            Map<String, Binding> outputs,
            List<WorkflowNode> nodes,
            List<WorkflowEdge> edges,
            Layout layout) {

        public Workflow {
            Check.range("schemaVersion", schemaVersion, 1, 1);
            checkAsset(name, title);
            Check.length("description", description, 0, 2000);
            checkObject("inputs", inputs);
            outputs = checkOutputs("outputs", outputs);
            Check.required("nodes", nodes);
            nodes = Check.copy("nodes", nodes);
            Check.size("nodes", nodes, 1, MAX_LAYER_NODES);
            checkTotal(nodes.stream().mapToInt(WorkflowNode::count).sum());
            Check.required("edges", edges);
            edges = Check.copy("edges", edges);
        }
    }

    private static void checkAsset(String name, String title) {
        Check.required("name", name);
        Check.format("name", name, Format.ASSET_NAME);
        checkTitle(title);
    }

    private static void checkTitle(String title) {
        Check.required("title", title);
        Check.length("title", title, 1, 80);
    }

    private static void checkTotal(int nodes) {
        Check.that(nodes <= MAX_TOTAL_NODES,
                "连同容器内部一共 " + nodes + " 个节点，最多 " + MAX_TOTAL_NODES + " 个");
    }

    public record WorkflowNode(
            String id,
            String type,
            long typeVersion,
            String title,
            Map<String, JsonNode> params,
            Map<String, Binding> inputs,
            NodePolicy policy,
            WorkflowBody body) {

        public WorkflowNode {
            checkNode(id, type, typeVersion, title);
            params = checkParams(params);
            inputs = checkBindings("inputs", inputs);
        }

        private int count() {
            return 1 + (body == null ? 0 : body.nodes().stream().mapToInt(WorkflowNode::count).sum());
        }
    }

    private static void checkNode(String id, String type, long typeVersion, String title) {
        Check.required("id", id);
        Check.format("id", id, Format.NODE_ID);
        Check.required("type", type);
        Check.format("type", type, Format.NODE_TYPE);
        Check.version("typeVersion", typeVersion);
        Check.length("title", title, 0, 80);
    }

    /** output 在每一轮结束时求值。 */
    public record WorkflowBody(List<WorkflowNode> nodes, List<WorkflowEdge> edges, Map<String, Binding> output) {

        public WorkflowBody {
            Check.required("nodes", nodes);
            nodes = Check.copy("nodes", nodes);
            Check.size("nodes", nodes, 1, MAX_LAYER_NODES);
            Check.required("edges", edges);
            edges = Check.copy("edges", edges);
            Check.required("output", output);
            output = checkOutputs("output", output);
        }
    }

    public enum OnError {
        @JsonProperty("fail") FAIL,
        @JsonProperty("route") ROUTE
    }

    /** 定义里写的策略，没写的字段用默认值；计划里填好默认值的是 {@link PlanPolicy}。 */
    public record NodePolicy(Long timeoutMs, RetryChoice retry, OnError onError) {

        public NodePolicy {
            checkTimeout(timeoutMs);
        }
    }

    private static void checkTimeout(Long timeoutMs) {
        Check.range("timeoutMs", timeoutMs, 100, 86_400_000);
    }

    /** 定义里写的重试策略，四个字段都可以不写。 */
    public record RetryChoice(Long max, Long backoffMs, Long factor, Long maxBackoffMs) {

        public RetryChoice {
            filled(max, backoffMs, factor, maxBackoffMs);
        }

        /** 没写的字段填上默认值。 */
        public Retry filled() {
            return filled(max, backoffMs, factor, maxBackoffMs);
        }

        private static Retry filled(Long max, Long backoffMs, Long factor, Long maxBackoffMs) {
            return new Retry(
                    max == null ? 0 : max,
                    backoffMs == null ? 500 : backoffMs,
                    factor == null ? 2 : factor,
                    maxBackoffMs == null ? 60_000 : maxBackoffMs);
        }
    }

    /** max 是首次执行之外最多再试几次。 */
    public record Retry(long max, long backoffMs, long factor, long maxBackoffMs) {

        public Retry {
            Check.range("max", max, 0, 10);
            Check.range("backoffMs", backoffMs, 0, 600_000);
            Check.range("factor", factor, 1, 4);
            Check.count("maxBackoffMs", maxBackoffMs);
            Check.that(maxBackoffMs >= backoffMs,
                    "maxBackoffMs（" + maxBackoffMs + "）不能小于 backoffMs（" + backoffMs + "）");
        }
    }

    /** 只表示先后，不带数据。port 不写是 ok。 */
    public record WorkflowEdge(String from, String port, String to) {

        public WorkflowEdge {
            Check.required("from", from);
            Check.format("from", from, Format.NODE_ID);
            Check.format("port", port, Format.NODE_ID);
            Check.required("to", to);
            Check.format("to", to, Format.NODE_ID);
        }
    }

    /** 画布上的位置，不影响执行。键是节点路径。 */
    public record Layout(Map<String, Position> nodes, Viewport viewport) {

        public Layout {
            Check.required("nodes", nodes);
            Check.entries(nodes, (path, position) -> Check.format("nodes", path, Format.NODE_PATH));
            nodes = Check.copy("nodes", nodes);
        }
    }

    public record Position(long x, long y) {

        public Position {
            Check.integer("x", x);
            Check.integer("y", y);
        }
    }

    /** zoom 是百分数。 */
    public record Viewport(long x, long y, long zoom) {

        public Viewport {
            Check.integer("x", x);
            Check.integer("y", y);
            Check.integer("zoom", zoom);
        }
    }

    // 执行计划

    /** nodes 先按层级升序，同一层级内再按 id 升序；entry 是没有入边的节点。hash 由工作台 API 填，编译器不填。 */
    public record Plan(
            long planVersion,
            PlanDefinition definition,
            TypeDescriptor inputs,
            List<PlanNode> nodes,
            List<String> entry,
            Map<String, Binding> outputs,
            String hash) {

        public Plan {
            Check.range("planVersion", planVersion, 1, 1);
            Check.required("definition", definition);
            checkObject("inputs", inputs);
            nodes = checkPlanNodes(nodes);
            checkTotal(nodes.stream().mapToInt(PlanNode::count).sum());
            entry = checkEntry(entry);
            outputs = checkOutputs("outputs", outputs);
            Check.format("hash", hash, Format.HASH);
        }
    }

    private static List<PlanNode> checkPlanNodes(List<PlanNode> nodes) {
        Check.required("nodes", nodes);
        Check.size("nodes", nodes, 1, MAX_LAYER_NODES);
        return Check.copy("nodes", nodes);
    }

    private static List<String> checkEntry(List<String> entry) {
        Check.size("entry", entry, 1, Integer.MAX_VALUE);
        return checkNodeIds("entry", entry);
    }

    private static List<String> checkNodeIds(String field, List<String> ids) {
        Check.required(field, ids);
        List<String> copy = Check.copy(field, ids);
        Check.unique(field, copy);
        Check.each(field, copy, Format.NODE_ID);
        return copy;
    }

    public record PlanDefinition(String name, String hash) {

        public PlanDefinition {
            Check.required("name", name);
            Check.format("name", name, Format.ASSET_NAME);
            Check.required("hash", hash);
            Check.format("hash", hash, Format.HASH);
        }
    }

    /**
     * kind 是任务的路由字段，要交给执行器的节点才有。in 按 from、port 升序；out 是出口 → 后继节点，
     * 没有连线的出口是空的；refs 是引用到的、同一层的节点。
     */
    public record PlanNode(
            String id,
            String type,
            long typeVersion,
            String title,
            Map<String, JsonNode> params,
            Map<String, Binding> inputs,
            PlanPolicy policy,
            String kind,
            List<InEdge> in,
            Map<String, List<String>> out,
            List<String> refs,
            PlanBody body) {

        public PlanNode {
            checkNode(id, type, typeVersion, title);
            Check.required("params", params);
            params = checkParams(params);
            Check.required("inputs", inputs);
            inputs = checkBindings("inputs", inputs);
            Check.required("policy", policy);
            Check.format("kind", kind, Format.TASK_KIND);
            Check.required("in", in);
            in = Check.copy("in", in);
            Check.unique("in", in);
            Check.required("out", out);
            Check.that(!out.isEmpty(), "out 里至少有一个出口");
            Check.entries(out, (port, next) -> {
                Check.format("out", port, Format.NODE_ID);
                checkNodeIds("out", next);
            });
            out = Check.copy("out", out);
            refs = checkNodeIds("refs", refs);
        }

        private int count() {
            return 1 + (body == null ? 0 : body.nodes().stream().mapToInt(PlanNode::count).sum());
        }
    }

    /** 默认值全部填好，对这种节点不适用的字段没有。 */
    public record PlanPolicy(Long timeoutMs, Retry retry, OnError onError) {

        public PlanPolicy {
            checkTimeout(timeoutMs);
            Check.required("onError", onError);
        }
    }

    public record InEdge(String from, String port) {

        public InEdge {
            Check.required("from", from);
            Check.format("from", from, Format.NODE_ID);
            Check.required("port", port);
            Check.format("port", port, Format.NODE_ID);
        }
    }

    public record PlanBody(List<PlanNode> nodes, List<String> entry, Map<String, Binding> output) {

        public PlanBody {
            nodes = checkPlanNodes(nodes);
            entry = checkEntry(entry);
            Check.required("output", output);
            output = checkOutputs("output", output);
        }
    }

    // 插件清单

    /** 包里的 plugin.json。dependencies 是插件名 → 版本范围：确切的 1.2.0，或 ^1.2.0。 */
    public record PluginManifest(
            long manifestVersion,
            String name,
            String version,
            String title,
            String description,
            PluginEngine engine,
            PluginContributes contributes,
            PluginPermissions permissions,
            Map<String, String> dependencies) {

        private static final Set<String> RESERVED = Set.of("core", "builtin", "local", "wasm", "mcp");

        public PluginManifest {
            Check.range("manifestVersion", manifestVersion, 1, 1);
            Check.required("name", name);
            Check.format("name", name, Format.PLUGIN_NAME);
            Check.that(!RESERVED.contains(name), "插件不能叫 " + name);
            Check.required("version", version);
            Check.format("version", version, Format.SEM_VER);
            checkTitle(title);
            Check.length("description", description, 0, 2000);
            Check.required("engine", engine);
            Check.required("permissions", permissions);
            dependencies = Check.copy("dependencies", dependencies);
            Check.entries(dependencies, (plugin, range) -> {
                Check.format("dependencies", plugin, Format.PLUGIN_NAME);
                Check.format("dependencies", range.startsWith("^") ? range.substring(1) : range, Format.SEM_VER);
            });
        }
    }

    public record PluginEngine(long abi) {

        public PluginEngine {
            Check.range("abi", abi, 1, 1);
        }
    }

    /** skills 的每一项是一个目录，rules 的每一项是一个文件。 */
    public record PluginContributes(
            List<PluginTool> tools,
            List<PluginNodeType> nodeTypes,
            List<String> skills,
            List<String> rules,
            List<PluginMcpServer> mcpServers) {

        public PluginContributes {
            tools = Check.copy("tools", tools);
            nodeTypes = Check.copy("nodeTypes", nodeTypes);
            skills = checkPackagePaths("skills", skills);
            rules = checkPackagePaths("rules", rules);
            mcpServers = Check.copy("mcpServers", mcpServers);
        }
    }

    private static List<String> checkPackagePaths(String field, List<String> paths) {
        List<String> copy = Check.copy(field, paths);
        if (copy != null) {
            copy.forEach(path -> checkPackagePath(field, path));
        }
        return copy;
    }

    /** 用单个 / 隔开的几段，每段不是空的、. 和 ..，里面没有反斜杠、冒号、控制字符和行分隔符。 */
    private static void checkPackagePath(String field, String path) {
        Check.required(field, path);
        boolean ok = path.chars().noneMatch(c -> c < ' ' || "\\:\u007f\u2028\u2029".indexOf(c) >= 0)
                && Stream.of(path.split("/", -1)).noneMatch(Set.of("", ".", "..")::contains);
        Check.that(ok, field + " 不是包内的相对路径：" + path);
    }

    public enum Effects {
        @JsonProperty("read") READ,
        @JsonProperty("write") WRITE
    }

    public record PluginTool(
            String name,
            String title,
            String description,
            String wasm,
            TypeDescriptor input,
            TypeDescriptor output,
            Effects effects,
            PluginLimits limits) {

        public PluginTool {
            Check.required("name", name);
            Check.format("name", name, Format.NODE_ID);
            Check.required("title", title);
            Check.required("description", description);
            checkPackagePath("wasm", wasm);
            Check.required("input", input);
            Check.required("effects", effects);
        }
    }

    /** 只能把限制往小里收，没写的用上限。 */
    public record PluginLimits(Long fuel, Long timeoutMs, Long memoryMb) {

        public PluginLimits {
            Check.range("fuel", fuel, 20_000_000, 1_000_000_000);
            Check.range("timeoutMs", timeoutMs, 100, 5000);
            Check.range("memoryMb", memoryMb, 8, 64);
        }
    }

    /** tool 是 contributes.tools 里某个工具的名字。 */
    public record PluginNodeType(String name, String title, String tool) {

        public PluginNodeType {
            Check.required("name", name);
            Check.format("name", name, Format.NODE_ID);
            checkTitle(title);
            Check.required("tool", tool);
            Check.format("tool", tool, Format.NODE_ID);
        }
    }

    public enum Transport {
        @JsonProperty("stdio") STDIO,
        @JsonProperty("http") HTTP
    }

    /** transport 是 stdio 时有 command，是 http 时有 url。 */
    public record PluginMcpServer(String name, Transport transport, List<String> command, String url) {

        public PluginMcpServer {
            Check.required("name", name);
            Check.format("name", name, Format.PLUGIN_NAME);
            Check.required("transport", transport);
            command = Check.copy("command", command);
            Check.size("command", command, 1, Integer.MAX_VALUE);
            Check.notEmpty("url", url);
            boolean stdio = transport == Transport.STDIO;
            Check.that((command != null) == stdio && (url == null) == stdio,
                    "stdio 要写 command、不写 url，http 要写 url、不写 command");
        }
    }

    public enum Storage {
        @JsonProperty("none") NONE,
        @JsonProperty("kv") KV
    }

    /** network 是主机名。 */
    public record PluginPermissions(List<String> network, List<String> secrets, Storage storage) {

        public PluginPermissions {
            Check.required("network", network);
            network = Check.copy("network", network);
            network.forEach(host -> Check.notEmpty("network", host));
            Check.required("secrets", secrets);
            secrets = Check.copy("secrets", secrets);
            secrets.forEach(secret -> Check.notEmpty("secrets", secret));
            Check.required("storage", storage);
        }
    }

    // 规则、智能体定义

    @JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "kind")
    @JsonSubTypes({
        @JsonSubTypes.Type(value = InstructionRule.class, name = "instruction"),
        @JsonSubTypes.Type(value = GuardRule.class, name = "guard")
    })
    public sealed interface Rule permits InstructionRule, GuardRule {
        String name();

        String title();

        Scope scope();

        Boolean locked();
    }

    public enum Scope {
        @JsonProperty("global") GLOBAL,
        @JsonProperty("workspace") WORKSPACE,
        @JsonProperty("agent") AGENT
    }

    /** 说明规则：进上下文给模型看。priority 不写是 50。 */
    public record InstructionRule(
            long ruleVersion,
            String name,
            String title,
            Scope scope,
            Boolean locked,
            RuleActivation activation,
            String text,
            Long priority) implements Rule {

        public InstructionRule {
            checkRule(ruleVersion, name, title, scope, locked);
            Check.required("activation", activation);
            Check.required("text", text);
            Check.length("text", text, 1, 8000);
            Check.range("priority", priority, 0, 100);
        }
    }

    /** 守卫规则：在工具执行前判定。 */
    public record GuardRule(
            long ruleVersion,
            String name,
            String title,
            Scope scope,
            Boolean locked,
            RuleMatch match,
            GuardEffect effect,
            String reason) implements Rule {

        public GuardRule {
            checkRule(ruleVersion, name, title, scope, locked);
            Check.required("match", match);
            Check.required("effect", effect);
        }
    }

    private static void checkRule(long ruleVersion, String name, String title, Scope scope, Boolean locked) {
        Check.range("ruleVersion", ruleVersion, 1, 1);
        checkAsset(name, title);
        Check.required("scope", scope);
        Check.that(!Boolean.TRUE.equals(locked) || scope == Scope.GLOBAL, "只有 global 的规则可以上锁");
    }

    /** 从宽到严排，几条都命中时取最严格的。 */
    public enum GuardEffect {
        @JsonProperty("allow") ALLOW,
        @JsonProperty("confirm") CONFIRM,
        @JsonProperty("deny") DENY
    }

    public enum ActivationMode {
        @JsonProperty("always") ALWAYS,
        @JsonProperty("tool") TOOL,
        @JsonProperty("manual") MANUAL
    }

    /** mode 是 tool 时才有 tools。 */
    public record RuleActivation(ActivationMode mode, List<String> tools) {

        public RuleActivation {
            Check.required("mode", mode);
            Check.that((mode == ActivationMode.TOOL) == (tools != null),
                    "mode 是 tool 时要写 tools，别的时候不能写");
            tools = checkSelectors(tools);
        }
    }

    private static List<String> checkSelectors(List<String> tools) {
        List<String> copy = Check.copy("tools", tools);
        Check.size("tools", copy, 1, Integer.MAX_VALUE);
        Check.each("tools", copy, Format.TOOL_SELECTOR);
        return copy;
    }

    /** when 引用的来源只有 args。 */
    public record RuleMatch(List<String> tools, Condition when) {

        public RuleMatch {
            Check.required("tools", tools);
            tools = checkSelectors(tools);
            if (when != null) {
                when.checkRefs(Format.ARGS_PATH);
            }
        }
    }

    /** model 是模型档位的名字，不写用默认的。 */
    public record Agent(
            long agentVersion,
            String name,
            String title,
            String instructions,
            String model,
            List<String> tools,
            List<RuleReference> rules,
            List<SkillReference> skills,
            AgentLimits limits) {

        /** 工具之外，智能体还可以带流程和别的智能体。 */
        private static final Pattern ASSET = Pattern.compile("(workflow|agent)/[a-z][a-z0-9-]{0,62}");

        public Agent {
            Check.range("agentVersion", agentVersion, 1, 1);
            checkAsset(name, title);
            Check.required("instructions", instructions);
            Check.length("instructions", instructions, 1, 20_000);
            Check.notEmpty("model", model);
            Check.required("tools", tools);
            tools = Check.copy("tools", tools);
            tools.forEach(tool -> Check.that(
                    Format.TOOL_NAME.matches(tool) || ASSET.matcher(tool).matches(), "不是工具名：" + tool));
            rules = Check.copy("rules", rules);
            skills = Check.copy("skills", skills);
        }
    }

    /** version 不写时，运行开始时定为当时最新的发布版。 */
    public record RuleReference(String name, Long version) {

        public RuleReference {
            Check.required("name", name);
            Check.format("name", name, Format.ASSET_NAME);
            Check.version("version", version);
        }
    }

    public record SkillReference(String name, Long version) {

        public SkillReference {
            Check.required("name", name);
            Check.notEmpty("name", name);
            Check.version("version", version);
        }
    }

    /** maxSteps 不写是 8，contextChars 不写是 24000。 */
    public record AgentLimits(Long maxSteps, Long contextChars) {

        public AgentLimits {
            Check.range("maxSteps", maxSteps, 1, 8);
            Check.range("contextChars", contextChars, 2000, 200_000);
        }
    }
}
