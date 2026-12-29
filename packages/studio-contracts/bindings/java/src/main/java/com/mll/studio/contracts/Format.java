package com.mll.studio.contracts;

import java.util.regex.Pattern;

/** 名字和编号的格式，和 schemas/common.schema.json 里的相同。 */
public enum Format {
    TIMESTAMP("Timestamp", "\\d{4}-\\d{2}-\\d{2}T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}Z"),
    HASH("Hash", "sha256:[0-9a-f]{64}"),
    BLOB_REF("BlobRef", "blob:sha256:[0-9a-f]{64}"),
    RUN_ID("RunId", "run_[A-Za-z0-9_-]{1,124}"),
    TASK_ID("TaskId", "task_[A-Za-z0-9_-]{1,123}"),
    EXECUTOR_ID("ExecutorId", "exe_[A-Za-z0-9_-]{1,60}"),
    TIMER_ID("TimerId", "tmr_[A-Za-z0-9_-]{1,124}"),
    ASSET_NAME("AssetName", "[a-z][a-z0-9-]{0,62}"),
    PLUGIN_NAME("PluginName", "[a-z][a-z0-9-]{0,31}"),
    SEM_VER("SemVer", "(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)"),
    IDEMPOTENCY_KEY("IdempotencyKey", "run_[A-Za-z0-9_-]{1,124}:" + Parts.NODE_PATH),
    NODE_ID("NodeId", Parts.NODE_ID),
    NODE_TYPE("NodeType", "[a-z][a-z0-9-]{0,31}/" + Parts.NODE_ID),
    NODE_PATH("NodePath", Parts.NODE_PATH),
    FIELD_NAME("FieldName", "[a-z][A-Za-z0-9_]{0,31}"),
    TOOL_NAME("ToolName", "((builtin|local)/" + Parts.NODE_ID
            + "|wasm/[a-z][a-z0-9-]{0,31}/" + Parts.NODE_ID
            + "|mcp/[a-z][a-z0-9-]{0,31}/[A-Za-z0-9_.-]{1,64})"),
    TASK_KIND("TaskKind", "[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})+"),
    TOOL_SELECTOR("ToolSelector", "[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})*/([A-Za-z0-9_.-]{1,64}|\\*)"),
    REF_PATH("RefPath", "(inputs|nodes\\." + Parts.NODE_ID + "\\.(output|error)|item|index"
            + "|vars\\.[A-Za-z_][A-Za-z0-9_]*)" + Parts.FIELDS),
    ARGS_PATH("ArgsPath", "args" + Parts.FIELDS);

    /** Schema 的 $defs 里的名字。 */
    public final String schema;
    private final Pattern pattern;

    Format(String schema, String pattern) {
        this.schema = schema;
        this.pattern = Pattern.compile(pattern);
    }

    public boolean matches(String text) {
        return pattern.matcher(text).matches();
    }

    /** 和 Schema 里的写法相同的正则，带首尾的 ^ 和 $。 */
    public String pattern() {
        return "^" + pattern + "$";
    }

    private static final class Parts {
        static final String NODE_ID = "[a-z][a-z0-9_]{0,31}";
        static final String SEGMENT = NODE_ID + "(\\[(0|[1-9][0-9]*)\\])?";
        static final String NODE_PATH = SEGMENT + "(/" + SEGMENT + ")*";
        static final String FIELDS = "(\\.([A-Za-z_][A-Za-z0-9_]*|0|[1-9][0-9]*))*";
    }
}
