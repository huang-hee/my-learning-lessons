package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 自己写的测试放在这里，在练习目录运行 mvn test。判题用的是另一份测试。 */
class ImportTest {
    // region test-parse
    @Test
    void parseLineKeepsBarsInText() {
        Message message = SessionReader.parseLine("assistant|38|每晚 600 元 | 其他 400 元", 2);
        assertEquals(new Message("assistant", 38, "每晚 600 元 | 其他 400 元"), message);
    }
    // endregion test-parse

    // region test-cause
    @Test
    void badTokenCountKeepsTheCause() {
        AgentException thrown =
                assertThrows(AgentException.class, () -> SessionReader.parseLine("user|三十|你好", 7));
        assertEquals(ErrorCode.SESSION_CORRUPTED, thrown.code());
        assertInstanceOf(NumberFormatException.class, thrown.getCause());
    }
    // endregion test-cause

    // region test-close
    @Test
    void loadClosesTheReaderWhenReadingFails() {
        List<String> events = new ArrayList<>();
        Reader broken = new Reader() {
            @Override
            public int read(char[] buffer, int offset, int length) throws IOException {
                throw new IOException("磁盘读取失败");
            }

            @Override
            public void close() {
                events.add("close");
            }
        };
        AgentException thrown =
                assertThrows(AgentException.class, () -> new SessionReader(id -> broken).load("travel"));
        assertEquals(ErrorCode.SESSION_UNAVAILABLE, thrown.code());
        assertEquals(List.of("close"), events);
    }
    // endregion test-close

    // region test-rollback
    @Test
    void failedInsertRollsBack() {
        List<String> events = new ArrayList<>();
        SessionStore store = new SessionStore() {
            @Override
            public void begin() {
                events.add("begin");
            }

            @Override
            public void insert(Session session) throws SQLException {
                throw new SQLException("连接断开");
            }

            @Override
            public void commit() {
                events.add("commit");
            }

            @Override
            public void rollback() {
                events.add("rollback");
            }
        };
        SessionReader reader = new SessionReader(id -> new StringReader("user|1|你好"));
        assertThrows(AgentException.class, () -> new Importer(reader, store).importSession("travel"));
        assertEquals(List.of("begin", "rollback"), events);
    }
    // endregion test-rollback

    // region test-body
    @Test
    void unknownErrorsDoNotLeakDetails() {
        ErrorBody body = ErrorResponses.toBody(new IllegalStateException("jdbc:postgresql://10.0.0.8 密码错误"));
        assertEquals(500, body.status());
        assertEquals("服务内部错误", body.message());
    }
    // endregion test-body
}
