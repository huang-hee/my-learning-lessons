package com.mll.agentcore.db;

import com.mll.agentcore.config.StartupException;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

/**
 * 同一个数据文件同时只允许一个实例使用。
 * 第二个实例要是也打开它，启动时会把第一个实例正在执行的任务当成「上次没结束的」改成失败。
 *
 * 锁的是旁边的「数据文件.lock」，主库仍可以用 sqlite3 命令查看。
 * FileChannel.tryLock 拿的是操作系统的文件锁，进程崩溃或被强制结束时由系统释放，不会挡住重启。
 */
public final class InstanceLock implements AutoCloseable {

    private final FileChannel channel;

    private InstanceLock(FileChannel channel) {
        this.channel = channel;
    }

    // region 独占数据文件
    public static InstanceLock acquire(Path dbPath) {
        FileChannel channel = null;
        try {
            Path real = realPath(dbPath.toAbsolutePath());
            channel = FileChannel.open(real.resolveSibling(real.getFileName() + ".lock"),
                    StandardOpenOption.CREATE, StandardOpenOption.WRITE);
            FileLock lock = tryLock(channel);
            if (lock == null) {
                channel.close();
                throw new StartupException("数据文件 " + dbPath + " 正被另一个实例使用",
                        "同时运行两个实例时，给第二个指定另一个端口和数据文件，"
                                + "如 PORT=4021 DB_PATH=data/agent-core-4021.db");
            }
            return new InstanceLock(channel);
        } catch (IOException e) {
            closeQuietly(channel);
            throw new StartupException("无法独占数据文件 " + dbPath + "：" + e,
                    "确认 DB_PATH 指向一个文件（不是目录），所在目录可写", e);
        }
    }
    // endregion 独占数据文件

    /**
     * 数据文件的真实路径。锁文件名由它得来：按传入的路径拼的话，
     * 通过符号链接指到同一个数据文件的两个实例会各锁各的。
     */
    private static Path realPath(Path dbPath) throws IOException {
        Files.createDirectories(dbPath.getParent());
        if (!Files.exists(dbPath, LinkOption.NOFOLLOW_LINKS)) {
            // 第一次启动，数据文件还没创建：只解析所在目录
            return dbPath.getParent().toRealPath().resolve(dbPath.getFileName());
        }
        if (!Files.exists(dbPath)) {
            throw new StartupException("DB_PATH " + dbPath + " 是符号链接，但它指向的文件不存在",
                    "把 DB_PATH 改成真实的文件路径");
        }
        return dbPath.toRealPath();
    }

    /** 被别的进程占用时返回 null；同一个进程里重复加锁时 JDK 改为抛异常，这里合成一种结果。 */
    private static FileLock tryLock(FileChannel channel) throws IOException {
        try {
            return channel.tryLock();
        } catch (OverlappingFileLockException e) {
            return null;
        }
    }

    @Override
    public void close() throws IOException {
        // 关闭通道就释放了锁
        channel.close();
    }

    private static void closeQuietly(FileChannel channel) {
        try {
            if (channel != null) {
                channel.close();
            }
        } catch (IOException e) {
            // 已经在报告更重要的错误
        }
    }
}
