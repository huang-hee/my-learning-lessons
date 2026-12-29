package com.mll.replay;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.mll.replay.Model.Approval;
import com.mll.replay.Model.Message;
import com.mll.replay.Model.Operator;
import com.mll.replay.Model.Owner;
import com.mll.replay.Model.Problem;
import com.mll.replay.Model.Ticket;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 你自己的测试，用 mvn -q test 运行。判题不看它，可以随意增减。 */
class ReplayTest {
    private static final Owner OWNER = new Owner("tenant-a", "user-1", "workspace-1");
    private static final Approval APPROVAL = new Approval("evt-1", "WO-1", "INC-1", "APPROVED");

    @TempDir
    Path directory;

    private Connector connector;
    private Workbench workbench;

    @BeforeEach
    void open() throws Exception {
        connector = new Connector(directory.resolve("connector.sqlite"));
        workbench = new Workbench(directory.resolve("workbench.sqlite"));
    }

    private void failThreeTimes() throws Exception {
        connector.register(OWNER, APPROVAL, "req-1", "trace-1", 0);
        for (long now : new long[] {0, 5, 15}) {
            connector.deliverNext(now, (message, at) -> {
                throw new IOException("HTTP 503");
            });
        }
    }

    @Test
    void refusesUnknownDecision() {
        assertEquals("rejected", Connector.toLocal("REJECTED"));
        assertThrows(Problem.class, () -> Connector.toLocal("WITHDRAWN"));
    }

    @Test
    void failsThreeTimes() throws Exception {
        failThreeTimes();
        var round = connector.find(OWNER, "evt-1").rounds().getFirst();
        assertEquals("dead_letter", round.status());
        assertEquals(3, round.attempts().size());
    }

    @Test
    void replaysWithScope() throws Exception {
        failThreeTimes();
        var viewer = new Operator(OWNER, "viewer", Set.of("runs:write"), "req-2");
        assertEquals(403, assertThrows(Problem.class, () -> connector.replay(viewer, "evt-1", 1, 60)).status());
        var operator = new Operator(OWNER, "operator", Set.of("approvals:write"), "req-3");
        assertEquals(2, connector.replay(operator, "evt-1", 1, 60));
        assertEquals(409, assertThrows(Problem.class, () -> connector.replay(operator, "evt-1", 1, 60)).status());
    }

    @Test
    void appliesOnce() throws Exception {
        var message = new Message(OWNER, "evt-1", "WO-1", "INC-1", "approved", "req-1", "trace-1");
        assertTrue(workbench.receive(message, 0));
        assertFalse(workbench.receive(message, 5));
        assertEquals(new Ticket("approved", 1), workbench.ticket(OWNER, "WO-1"));
    }
}
