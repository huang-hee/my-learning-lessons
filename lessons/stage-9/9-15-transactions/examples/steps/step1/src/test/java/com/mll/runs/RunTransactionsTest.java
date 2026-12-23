package com.mll.runs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(properties = "spring.datasource.hikari.maximum-pool-size=3")
class RunTransactionsTest {
    @Autowired
    RunService runs;

    @Autowired
    NoteService notes;

    @Autowired
    NoteImporter importer;

    @Autowired
    RunFeed feed;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    DataSource pool;

    @BeforeEach
    void clean() {
        jdbc.sql("truncate runs, messages, events, notes").update();
    }

    /** 一次进行中的运行，直接写进表里。 */
    private String givenRun(String question) {
        jdbc.sql("insert into runs (id) values ('r1')").update();
        jdbc.sql("insert into messages (run_id, role, content) values ('r1', 'user', :text)")
                .param("text", question)
                .update();
        return "r1";
    }

    private int count(String table) {
        return jdbc.sql("select count(*) from " + table).query(Integer.class).single();
    }

    private List<String> types() {
        return jdbc.sql("select type from events order by seq").query(String.class).list();
    }

    // region test-create
    @Test
    void createWritesRunMessageAndEvent() {
        runs.create("你好");
        assertEquals(1, count("messages"));
        assertEquals(List.of("run.started"), types());
    }
    // endregion test-create

    // region test-finish
    @Test
    void failedFinishLeavesNoReply() {
        String runId = givenRun("长文");
        runs.execute(runId);
        assertEquals(List.of("run.failed"), types());
        assertEquals(1, count("messages"));
    }
    // endregion test-finish

    // region test-limit
    /** 前 3 条存得进去，第 4 条超出上限。 */
    private void saveFour(String runId) throws NoteLimitException {
        for (int i = 1; i <= 3; i++) {
            notes.save(runId, new Note("第 " + i + " 条", "内容"));
        }
        Note fourth = new Note("第 4 条", "内容");
        assertThrows(
                NoteLimitException.class, () -> notes.save(runId, fourth));
    }

    @Test
    void noteOverLimitIsRolledBack() throws Exception {
        String runId = givenRun("你好");
        saveFour(runId);
        assertEquals(3, count("notes"));
    }
    // endregion test-limit

    // region test-import
    @Test
    void importSkipsOnlyBadNotes() {
        String runId = givenRun("你好");
        List<Note> items = List.of(
                new Note("甲", "一"),
                new Note("乙", ""),
                new Note("丙", "三"));
        ImportResult result = importer.importAll(runId, items);
        assertEquals(new ImportResult(2, List.of("乙")), result);
        assertEquals(2, count("notes"));
    }

    @Test
    void importNeedsOnlyOneConnection() throws SQLException {
        String runId = givenRun("你好");
        try (Connection a = pool.getConnection();
                Connection b = pool.getConnection()) {
            List<Note> items = List.of(new Note("甲", "一"));
            assertEquals(1, importer.importAll(runId, items).saved());
        }
    }
    // endregion test-import

    // region test-feed
    @Test
    void subscribersHearOnlyCommittedEvents() throws Exception {
        String runId = givenRun("你好");
        List<String> heard = new ArrayList<>();
        Runnable cancel = feed.subscribe(event -> heard.add(event.data()));
        try {
            saveFour(runId);
        } finally {
            cancel.run();
        }
        assertEquals(List.of("第 1 条", "第 2 条", "第 3 条"), heard);
    }
    // endregion test-feed
}
