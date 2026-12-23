import java.io.IOException;

public class StackTraces {
    static class ImportException extends RuntimeException {
        ImportException(String message) {
            super(message);
        }

        ImportException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    public static void main(String[] args) {
        System.out.println("---- 没有带上 cause ----");
        print(() -> importSession("travel", false));
        System.out.println("---- 带上 cause ----");
        print(() -> importSession("travel", true));
    }

    static void importSession(String id, boolean keepCause) {
        try {
            readFile(id);
        } catch (IOException e) {
            if (keepCause) throw new ImportException("导入 " + id + " 失败", e);
            throw new ImportException("导入 " + id + " 失败");
        }
    }

    static void readFile(String id) throws IOException {
        openDisk(id);
    }

    static void openDisk(String id) throws IOException {
        throw new IOException("磁盘 " + id + ".txt 读到一半断开");
    }

    static void print(Runnable task) {
        try {
            task.run();
        } catch (ImportException e) {
            e.printStackTrace(System.out);
        }
    }
}
