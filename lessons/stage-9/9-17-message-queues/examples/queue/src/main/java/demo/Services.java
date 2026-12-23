package demo;

import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** 不启动 Spring 容器，直接连上 run.mjs 起的数据库和 Redis。 */
final class Services {
    private static final DriverManagerDataSource DATABASE = new DriverManagerDataSource(
            System.getenv("SPRING_DATASOURCE_URL"),
            System.getenv("SPRING_DATASOURCE_USERNAME"),
            System.getenv("SPRING_DATASOURCE_PASSWORD"));

    static final JdbcClient JDBC = JdbcClient.create(DATABASE);
    static final TransactionTemplate TX =
            new TransactionTemplate(new DataSourceTransactionManager(DATABASE));
    static final StringRedisTemplate REDIS = redis(System.getenv("SPRING_DATA_REDIS_URL"));
    static final StreamOperations<String, String, String> STREAMS = REDIS.opsForStream();

    private Services() {}

    static StringRedisTemplate redis(String url) {
        var factory = new LettuceConnectionFactory(
                LettuceConnectionFactory.createRedisConfiguration(url));
        factory.afterPropertiesSet();
        factory.start();
        return new StringRedisTemplate(factory);
    }
}
