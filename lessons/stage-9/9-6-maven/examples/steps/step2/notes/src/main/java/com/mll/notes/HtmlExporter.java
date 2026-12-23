package com.mll.notes;

import java.util.List;
import org.apache.commons.text.StringEscapeUtils;

/** 把笔记导出成 HTML。标题和正文来自用户，尖括号这些字符要转义。 */
public final class HtmlExporter {
    private HtmlExporter() {}

    public static String export(List<Note> notes) {
        StringBuilder html = new StringBuilder("<ul>\n");
        for (Note note : notes) {
            html.append("  <li><b>")
                    .append(StringEscapeUtils.escapeHtml4(note.title()))
                    .append("</b> ")
                    .append(StringEscapeUtils.escapeHtml4(note.body()))
                    .append("</li>\n");
        }
        return html.append("</ul>").toString();
    }
}
