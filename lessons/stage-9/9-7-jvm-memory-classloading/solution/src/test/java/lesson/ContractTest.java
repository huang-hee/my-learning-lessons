package lesson;

import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class ContractTest {
  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_reportsHeapUsageAndLimit")
  void step1_reportsHeapUsageAndLimit() {
    String summary = Main.memorySummary();
    assertTrue(summary.matches("heap\\.used=\\d+, heap\\.max=-?\\d+"));
  }

  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_reportsApplicationClassLoaderPackageCount")
  void step1_reportsApplicationClassLoaderPackageCount() {
    assertTrue(Main.loadCount() > 0);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_capturesOutOfMemoryAtBoundedHeap")
  void step2_capturesOutOfMemoryAtBoundedHeap() throws Exception {
    ProcessResult result = runWithSmallHeap();
    assertEquals(0, result.exitCode());
    assertTrue(result.output().contains("allocation=limited"), result.output());
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_smallHeapRunStillPrintsLoaderContext")
  void step2_smallHeapRunStillPrintsLoaderContext() throws Exception {
    ProcessResult result = runWithSmallHeap();
    assertTrue(result.output().contains("loader="));
    assertTrue(result.output().contains("packages="));
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_allocationWithoutSmallHeapCanComplete")
  void step3_allocationWithoutSmallHeapCanComplete() {
    Main.boundedAllocation();
    assertTrue(true);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_heapLimitIsPositiveForNormalJvm")
  void step3_heapLimitIsPositiveForNormalJvm() {
    assertTrue(java.lang.management.ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getMax() > 0);
  }

  private static ProcessResult runWithSmallHeap() throws IOException, InterruptedException {
    String classPath = java.util.Arrays.stream(System.getProperty("java.class.path").split(java.io.File.pathSeparator)).map(item -> Path.of(item).toAbsolutePath().toString()).collect(java.util.stream.Collectors.joining(java.io.File.pathSeparator));
    Process process = new ProcessBuilder("java", "-Xmx32m", "-cp", classPath, "lesson.Main")
        .redirectErrorStream(true).start();
    boolean finished = process.waitFor(10, TimeUnit.SECONDS);
    if (!finished) { process.destroyForcibly(); fail("-Xmx 实验超时"); }
    return new ProcessResult(process.exitValue(), new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8));
  }

  private record ProcessResult(int exitCode, String output) {}
}
