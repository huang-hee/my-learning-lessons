package demo;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.JdbcTest;
import org.springframework.context.ApplicationContext;

@JdbcTest
class JdbcSliceTest implements RealDatabase {
    @Test
    @DisplayName("只有数据源、事务和 JdbcClient")
    void contents(@Autowired ApplicationContext context) {
        Contents.print("@JdbcTest", context);
    }
}
