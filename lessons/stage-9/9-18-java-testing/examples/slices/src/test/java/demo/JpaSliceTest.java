package demo;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.context.ApplicationContext;

@DataJpaTest(showSql = false)
class JpaSliceTest implements RealDatabase {
    @Test
    @DisplayName("再加上 Hibernate 和 JPA 仓储")
    void contents(@Autowired ApplicationContext context) {
        Contents.print("@DataJpaTest", context);
    }
}
