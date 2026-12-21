package lesson;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.junit.jupiter.api.parallel.Resources;

class ContractTest {
  @Test
  @DisplayName("第 1 步：根 POM 声明 core 和 app 两个模块")
  void rootDeclaresModules() throws Exception {
    String parent = Files.readString(Path.of("../pom.xml"));
    assertTrue(parent.contains("<module>core</module>") && parent.contains("<module>app</module>"));
  }

  @Test
  @DisplayName("第 1 步：Formatter 去掉名字两端的空白")
  void formatterTrimsName() {
    assertEquals("hello, Ada", Formatter.message(" Ada "));
  }

  @Test
  @DisplayName("第 2 步：app 声明 com.mll.lesson:core 依赖")
  void appDeclaresCoreDependency() throws Exception {
    String pom = Files.readString(Path.of("pom.xml"));
    assertTrue(pom.contains("<artifactId>core</artifactId>"));
  }

  @Test
  @ResourceLock(Resources.SYSTEM_OUT)
  @DisplayName("第 2 步：Main 调用 Formatter，用默认名或参数输出问候")
  void mainUsesCoreFormatter() throws Exception {
    String source = Files.readString(Path.of("src/main/java/lesson/Main.java"));
    assertTrue(source.contains("Formatter.message"), "Main 需要调用 Formatter.message 生成问候");
    assertEquals("hello, maven", runMain());
    assertEquals("hello, Ada", runMain(" Ada "));
  }

  @Test
  @DisplayName("第 3 步：reactor 构建生成 core JAR")
  void reactorBuildProducesCoreJar() {
    assertTrue(Files.isRegularFile(Path.of("../core/target/core-1.0.jar")));
  }

  @Test
  @DisplayName("第 3 步：app 有已编译的 Main 入口")
  void appHasCompiledMain() {
    assertTrue(Files.isRegularFile(Path.of("target/classes/lesson/Main.class")));
  }

  private static String runMain(String... args) {
    PrintStream original = System.out;
    ByteArrayOutputStream output = new ByteArrayOutputStream();
    try (PrintStream capture = new PrintStream(output, true, StandardCharsets.UTF_8)) {
      System.setOut(capture);
      Main.main(args);
    } finally {
      System.setOut(original);
    }
    return output.toString(StandardCharsets.UTF_8).replaceFirst("\\R\\z", "");
  }
}
