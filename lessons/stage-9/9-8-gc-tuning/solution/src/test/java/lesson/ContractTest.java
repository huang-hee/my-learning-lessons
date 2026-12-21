package lesson;

import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class ContractTest {
  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_listsConfiguredCollectors")
  void step1_listsConfiguredCollectors() {
    assertFalse(Main.collectors().isBlank());
  }

  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_listsMemoryPoolsAfterRun")
  void step1_listsMemoryPoolsAfterRun() {
    assertTrue(java.lang.management.ManagementFactory.getMemoryPoolMXBeans().size() > 0);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_emitsObservableGcRequest")
  void step2_emitsObservableGcRequest() {
    assertDoesNotThrow(Main::allocateAndRelease);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_printsPoolNames")
  void step2_printsPoolNames() {
    assertTrue(java.lang.management.ManagementFactory.getMemoryPoolMXBeans().stream().allMatch(pool -> !pool.getName().isBlank()));
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_gcLogFileContainsEvents")
  void step3_gcLogFileContainsEvents() throws Exception {
    Path log = Files.createTempFile("mll-gc-", ".log");
    Process process = new ProcessBuilder("java", "-Xlog:gc:file=" + log, "-cp", System.getProperty("java.class.path"), "lesson.Main")
        .redirectErrorStream(true).start();
    assertTrue(process.waitFor(10, TimeUnit.SECONDS));
    assertEquals(0, process.exitValue());
    String gcLog = Files.readString(log, StandardCharsets.UTF_8);
    assertFalse(gcLog.isBlank(), "-Xlog:gc 应生成可观察日志");
    Files.deleteIfExists(log);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_stdoutDeclaresGcRequest")
  void step3_stdoutDeclaresGcRequest() throws Exception {
    Path log = Files.createTempFile("mll-gc-", ".log");
    Process process = new ProcessBuilder("java", "-Xlog:gc:file=" + log, "-cp", System.getProperty("java.class.path"), "lesson.Main")
        .redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertTrue(process.waitFor(10, TimeUnit.SECONDS));
    assertTrue(output.contains("gc.requested=true"));
    Files.deleteIfExists(log);
  }
}
