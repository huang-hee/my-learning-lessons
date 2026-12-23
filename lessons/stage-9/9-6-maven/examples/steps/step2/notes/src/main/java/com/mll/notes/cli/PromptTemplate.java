package com.mll.notes.cli;

import com.mll.notes.Note;
import java.io.StringWriter;
import java.util.List;
import org.apache.velocity.VelocityContext;
import org.apache.velocity.app.VelocityEngine;

/** 用 Velocity 模板拼出给模型的提示词。 */
final class PromptTemplate {
    private static final String TEMPLATE =
            """
            根据下面的笔记回答问题。
            #foreach($note in $notes)
            - ${note.title()}：${note.body()}
            #end
            问题：$question""";

    private PromptTemplate() {}

    static String render(List<Note> notes, String question) {
        VelocityEngine engine = new VelocityEngine();
        engine.init();
        VelocityContext context = new VelocityContext();
        context.put("notes", notes);
        context.put("question", question);
        StringWriter out = new StringWriter();
        engine.evaluate(context, out, "prompt", TEMPLATE);
        return out.toString();
    }
}
