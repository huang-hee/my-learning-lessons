package com.mll.notes;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import org.junit.jupiter.api.Test;

class HtmlExporterTest {
    @Test
    void escapesUserInput() {
        String html = HtmlExporter.export(List.of(new Note("报销 & 审批", "金额 <= 600")));
        assertEquals("<ul>\n  <li><b>报销 &amp; 审批</b> 金额 &lt;= 600</li>\n</ul>", html);
    }
}
