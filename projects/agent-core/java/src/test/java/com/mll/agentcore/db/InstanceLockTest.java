package com.mll.agentcore.db;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.mll.agentcore.config.StartupException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InstanceLockTest {

    @TempDir Path directory;

    @Test
    @DisplayName("第二次加锁失败，说明怎么另开一个实例；释放后可以再次加锁")
    void exclusive() throws IOException {
        Path db = directory.resolve("新目录/a.db");
        InstanceLock first = InstanceLock.acquire(db);
        assertThatThrownBy(() -> InstanceLock.acquire(db))
                .isInstanceOfSatisfying(StartupException.class,
                        e -> assertThat(e.action()).contains("PORT=", "DB_PATH="));
        first.close();
        InstanceLock.acquire(db).close();
    }

    @Test
    @DisplayName("通过符号链接指向同一个数据文件，仍然是同一把锁；悬空的链接不能启动")
    void symbolicLink() throws IOException {
        Path real = Files.createFile(directory.resolve("real.db"));
        Path link = Files.createSymbolicLink(directory.resolve("link.db"), real);
        Path dangling = Files.createSymbolicLink(
                directory.resolve("dangling.db"), directory.resolve("none.db"));
        try (InstanceLock lock = InstanceLock.acquire(real)) {
            assertThatThrownBy(() -> InstanceLock.acquire(link))
                    .isInstanceOf(StartupException.class);
        }
        assertThatThrownBy(() -> InstanceLock.acquire(dangling))
                .isInstanceOf(StartupException.class)
                .hasMessageContaining("符号链接");
    }
}
