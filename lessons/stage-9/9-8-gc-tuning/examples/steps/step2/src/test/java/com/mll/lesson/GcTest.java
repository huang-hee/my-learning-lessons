package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class GcTest {
    @Test
    void readsPausesOnly() {
        List<GcLog.Pause> pauses =
                GcLog.pauses(
                        Stream.of(
                                "[0.045s][info][gc,start] GC(0) Pause Young (Normal) (G1 Evacuation Pause)",
                                "[0.051s][info][gc      ] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 24M->23M(128M) 5.740ms",
                                "[0.112s][info][gc      ] GC(6) Concurrent Mark Cycle 27.243ms",
                                "[1.306s][info][gc      ] GC(9) Pause Full (G1 Compaction Pause) 127M->120M(128M) 38.105ms"));
        assertEquals(2, pauses.size());
        assertEquals(
                new GcLog.Pause("Young (Normal) (G1 Evacuation Pause)", 24, 23, 128, 5.74),
                pauses.getFirst());
        assertEquals(new GcLog.Summary(2, 1, 43.845, 38.105), GcLog.summarize(pauses));
    }

    @Test
    void exportsOneLinePerMessage() throws IOException {
        var out = new ByteArrayOutputStream();
        TranscriptExporter.export(
                List.of(new Message("user", "你好"), new Message("assistant", "在")), out);
        assertEquals("user：你好\nassistant：在\n", out.toString(StandardCharsets.UTF_8));
    }

    // region test-allocation
    @Test
    void exportAllocatesLittle() throws IOException {
        List<Message> messages = Service.newMessages("归档", 2_000, 20);
        var out = new ByteArrayOutputStream(1024 * 1024);
        var threads = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        long before = threads.getCurrentThreadAllocatedBytes();
        TranscriptExporter.export(messages, out);
        long megabytes = (threads.getCurrentThreadAllocatedBytes() - before) / 1024 / 1024;
        assertTrue(megabytes <= 10, "输出 " + out.size() + " 字节，分配了 " + megabytes + " MB");
    }
    // endregion test-allocation
}
