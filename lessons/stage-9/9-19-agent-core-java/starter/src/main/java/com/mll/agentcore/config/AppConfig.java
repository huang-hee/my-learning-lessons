package com.mll.agentcore.config;

import com.mll.agentcore.db.InstanceLock;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import org.apache.tomcat.util.buf.EncodedSolidusHandling;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.sqlite.SQLiteConfig;
import org.sqlite.SQLiteDataSource;

@Configuration
public class AppConfig {

    @Bean
    Settings settings(Environment environment) {
        return Settings.read(environment::getProperty);
    }

    // region 数据库
    /**
     * 参数里要 InstanceLock，不是因为用得到它，而是让 Spring 先创建它：
     * 误用同一个数据文件的第二个实例，在打开数据库之前就退出。
     * 销毁的顺序和创建相反，所以停机时先关连接池，再放锁。
     */
    @Bean
    HikariDataSource dataSource(Settings settings, InstanceLock lock) {
        SQLiteConfig sqlite = new SQLiteConfig();
        // WAL：命令行工具读库时不挡住写入；SQLite 默认不检查外键，要每个连接单独打开
        sqlite.setJournalMode(SQLiteConfig.JournalMode.WAL);
        sqlite.enforceForeignKeys(true);
        sqlite.setBusyTimeout(5000);
        SQLiteDataSource source = new SQLiteDataSource(sqlite);
        source.setUrl("jdbc:sqlite:" + settings.dbPath().toAbsolutePath());

        HikariConfig pool = new HikariConfig();
        pool.setDataSource(source);
        // SQLite 同一时刻只允许一个写事务。只给一个连接，写入就在连接池门口排队，
        // 不会在数据库里互相等锁；两个事务也不可能交错
        pool.setMaximumPoolSize(1);
        // 本地文件的连接不会失效，不用定期换新的
        pool.setMaxLifetime(0);
        return new HikariDataSource(pool);
    }

    @Bean(destroyMethod = "close")
    InstanceLock instanceLock(Settings settings) {
        return InstanceLock.acquire(settings.dbPath());
    }
    // endregion 数据库

    // region 模型客户端
    /**
     * 整个进程共用一个 HttpClient：它自带连接池和一个后台线程，每次新建会不断积累。
     *
     * <p>destroyMethod 留空：不写的话 Spring 会在停机时调用它的 close()，那个方法一直等到
     * 所有请求结束。执行器停下时已经中止了全部请求，不用再等。
     */
    @Bean(destroyMethod = "")
    HttpClient httpClient() {
        return HttpClient.newBuilder()
                // 默认会先尝试升级到 HTTP/2，有些模型服务不认识这个请求头
                .version(HttpClient.Version.HTTP_1_1)
                // 默认的模型服务在本机，不能被系统属性里的代理带走
                .proxy(HttpClient.Builder.NO_PROXY)
                .build();
    }
    // endregion 模型客户端

    // region 监听地址
    /** 端口和地址从 Settings 来，不走 server.port：它的转换会接受 PORT=0xFB4。 */
    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> listen(Settings settings) {
        return factory -> {
            try {
                factory.setAddress(InetAddress.getByName(settings.host()));
            } catch (UnknownHostException e) {
                throw new StartupException("HOST 的值「" + settings.host() + "」无法解析",
                        "HOST 填本机的 IP 地址，如 127.0.0.1 或 0.0.0.0", e);
            }
            factory.setPort(settings.port());
            // 地址里的 %2F 默认由 Tomcat 返回一个 400 的网页；放过去，由请求防火墙统一返回 404
            factory.addConnectorCustomizers(connector -> connector.setEncodedSolidusHandling(
                    EncodedSolidusHandling.PASS_THROUGH.getValue()));
        };
    }
    // endregion 监听地址
}
