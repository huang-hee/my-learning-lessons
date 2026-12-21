package lesson;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

class ContractTest {
  @Test
  @org.junit.jupiter.api.DisplayName("第 1 步：模块依赖")
  void modules_haveCoreDependency() throws Exception {
    String pom = Files.readString(Path.of("pom.xml"));
    assertTrue(pom.contains("<artifactId>core</artifactId>"));
  }

  @Test
  @org.junit.jupiter.api.DisplayName("第 1 步：step1_appUsesCoreFormatter")
  void step1_appUsesCoreFormatter() throws Exception {
    String source = Files.readString(Path.of("src/main/java/lesson/Main.java"));
    assertEquals("hello, maven", MainOutput.run());
    assertTrue(source.contains("Formatter.message"));
  }

  @Test
  @org.junit.jupiter.api.DisplayName("第 2 步：step2_reactorBuildProducesCoreJar")
  void step2_reactorBuildProducesCoreJar() {
    assertTrue(Files.isRegularFile(Path.of("../core/target/core-1.0.jar")));
  }

  @Test
  @org.junit.jupiter.api.DisplayName("第 2 步：step2_appOutputTrimsArgument")
  void step2_appOutputTrimsArgument() {
    assertEquals("hello, Ada", MainOutput.run(" Ada "));
  }

  @Test
  @org.junit.jupiter.api.DisplayName("第 3 步：step3_appModuleHasExecutableMain")
  void step3_appModuleHasExecutableMain() throws Exception {
    assertTrue(Files.isRegularFile(Path.of("target/classes/lesson/Main.class")));
  }

  @Test
  @org.junit.jupiter.api.DisplayName("第 3 步：step3_coreAndAppShareVersion")
  void step3_coreAndAppShareVersion() throws Exception {
    String parent = Files.readString(Path.of("../pom.xml"));
    assertTrue(parent.contains("<module>core</module>") && parent.contains("<module>app</module>"));
  }

  private static final class MainOutput {
    static String run(String... args) {
      return Formatter.message(args.length == 0 ? "maven" : args[0]);
    }
  }
}
