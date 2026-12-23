package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

class QuotaBookTest {
    // 死锁的测试自己不会结束，要给它一个期限；换一个线程执行才打断得了
    @Test
    @Timeout(value = 5, unit = TimeUnit.SECONDS, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
    void transfersBothWays() throws Exception {
        QuotaBook book = new QuotaBook(Map.of("s1", 1000L, "s2", 1000L));
        Together.run(8, index -> {
            for (int i = 0; i < 10_000; i++) {
                if (index % 2 == 0) book.transfer("s1", "s2", 1);
                else book.transfer("s2", "s1", 1);
            }
        });
        assertEquals(2000, book.balance("s1") + book.balance("s2"));
    }

    @Test
    void refusesWhenNotEnough() {
        QuotaBook book = new QuotaBook(Map.of("s1", 5L, "s2", 0L));
        assertFalse(book.transfer("s1", "s2", 6));
        assertEquals(5, book.balance("s1"));
    }
}
