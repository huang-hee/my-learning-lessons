package com.mll.agentcore.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.mll.agentcore.domain.Ids;
import com.mll.agentcore.domain.Note;
import com.mll.agentcore.domain.Timestamps;
import com.mll.agentcore.store.NoteStore;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

@Component
public class SaveNote implements Tool {

    private static final String SCHEMA = """
            {
              "description": "保存一条笔记，执行前需要用户确认",
              "type": "object",
              "required": ["title", "content"],
              "properties": {
                "title": { "type": "string", "minLength": 1, "maxLength": 100 },
                "content": { "type": "string", "minLength": 1, "maxLength": 2000 }
              },
              "additionalProperties": false
            }
            """;

    private final NoteStore notes;

    public SaveNote(NoteStore notes) {
        this.notes = notes;
    }

    @Override
    public String name() {
        return "save_note";
    }

    @Override
    public String description() {
        return "保存一条笔记，执行前需要用户确认";
    }

    @Override
    public String parameters() {
        return SCHEMA;
    }

    @Override
    public boolean needsApproval() {
        return true;
    }

    @Override
    public List<String> invalidFields(JsonNode arguments) {
        List<String> invalid = Arguments.unknownFields(arguments, Set.of("title", "content"));
        if (!Arguments.isText(arguments.get("title"), 100)) {
            invalid.add("title");
        }
        if (!Arguments.isText(arguments.get("content"), 2000)) {
            invalid.add("content");
        }
        return invalid;
    }

    // region 保存笔记
    /** 这里只准备好要写的内容，真正写入由执行器在记录 tool.completed 的事务里完成。 */
    @Override
    public ToolResult execute(JsonNode arguments, ToolContext context) {
        Note note = new Note(
                Ids.next("note"),
                context.runId(),
                arguments.get("title").textValue(),
                arguments.get("content").textValue(),
                Timestamps.now());
        return new ToolResult(
                Map.of("note_id", note.id()), () -> notes.insert(context.owner(), note));
    }
    // endregion 保存笔记
}
