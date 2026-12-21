package lesson;

import static org.junit.jupiter.api.Assertions.*;

import java.io.IOException;
import java.io.Reader;
import java.nio.CharBuffer;
import org.junit.jupiter.api.Test;

class ContractTest {
  private static final class TrackingReader extends Reader {
    private final boolean fail;
    private boolean closed;
    private int position;
    TrackingReader(boolean fail) { this.fail = fail; }
    @Override public int read(CharBuffer target) throws IOException {
      if (fail) throw new IOException("disk unavailable");
      if (position == 0) { target.put('r'); position++; return 1; }
      if (position == 1) { target.put('e'); position++; return 1; }
      if (position == 2) { target.put('a'); position++; return 1; }
      if (position == 3) { target.put('d'); position++; return 1; }
      if (position == 4) { target.put('y'); position++; return 1; }
      if (position == 5) { target.put('\n'); position++; return 1; }
      return -1;
    }
    @Override public int read(char[] buffer, int offset, int length) throws IOException {
      if (length == 0) return 0;
      CharBuffer target = CharBuffer.wrap(buffer, offset, length);
      return read(target);
    }
    @Override public void close() { closed = true; }
  }

  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_readsFirstLine")
  void step1_readsFirstLine() throws Exception {
    assertEquals("ready", Main.readFirstLine(new TrackingReader(false)));
  }

  @Test @org.junit.jupiter.api.DisplayName("第 1 步：step1_closesReaderOnSuccess")
  void step1_closesReaderOnSuccess() throws Exception {
    TrackingReader reader = new TrackingReader(false);
    Main.readFirstLine(reader);
    assertTrue(reader.closed);
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_closesReaderWhenReadFails")
  void step2_closesReaderWhenReadFails() {
    TrackingReader reader = new TrackingReader(true);
    Main.TaskException error = assertThrows(Main.TaskException.class, () -> Main.readFirstLine(reader));
    assertTrue(reader.closed);
    assertEquals("读取任务失败", error.getMessage());
  }

  @Test @org.junit.jupiter.api.DisplayName("第 2 步：step2_preservesOriginalCause")
  void step2_preservesOriginalCause() {
    TrackingReader reader = new TrackingReader(true);
    Main.TaskException error = assertThrows(Main.TaskException.class, () -> Main.readFirstLine(reader));
    assertInstanceOf(IOException.class, error.getCause());
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_emptyInputIsObservable")
  void step3_emptyInputIsObservable() {
    assertEquals("", Main.run(true));
  }

  @Test @org.junit.jupiter.api.DisplayName("第 3 步：step3_successOutputIsObservable")
  void step3_successOutputIsObservable() {
    assertEquals("ready", Main.run(false));
  }
}
