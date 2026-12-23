import java.time.Duration;
import jdk.jfr.consumer.RecordedEvent;
import jdk.jfr.consumer.RecordedFrame;
import jdk.jfr.consumer.RecordingStream;

/** 订阅 JFR 的 jdk.VirtualThreadPinned 事件，打印固定了多久、停在自己代码的哪一行。 */
public class PinnedEvents {
    public static void main(String[] args) throws Exception {
        // region stream
        try (RecordingStream events = new RecordingStream()) {
            events.enable("jdk.VirtualThreadPinned")
                    .withThreshold(Duration.ofMillis(20))
                    .withStackTrace();
            events.onEvent("jdk.VirtualThreadPinned", PinnedEvents::report);
            events.startAsync();
            Thread.startVirtualThread(PinnedEvents::refresh).join();
            events.stop(); // 等事件都送到再结束
        }
        // endregion stream
    }

    static void report(RecordedEvent event) {
        for (RecordedFrame frame : event.getStackTrace().getFrames()) {
            String type = frame.getMethod().getType().getName();
            if (type.startsWith("java.")) continue; // 跳过 JDK 内部的几层
            System.out.println(
                    "固定了 " + event.getDuration().toMillis() + " 毫秒，在 " + type + " 第 "
                            + frame.getLineNumber() + " 行");
            return;
        }
    }

    static synchronized void refresh() {
        try {
            Thread.sleep(300);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
