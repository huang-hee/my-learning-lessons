package demo;

import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** 数据库由 run.mjs 起好，地址在环境变量里。 */
interface RealDatabase {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("DATABASE_URL"));
        registry.add("spring.datasource.username", () -> System.getenv("DATABASE_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("DATABASE_PASSWORD"));
    }
}
