package demo.client;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 用 JdbcClient 读写会话表。 */
@SpringBootApplication
public class SessionTable {
    // region record
    record Session(String id, String ownerId, String title, Instant updatedAt) {}
    // endregion record

    // region insert
    @Repository
    static class Sessions {
        private final JdbcClient jdbc;

        Sessions(JdbcClient jdbc) {
            this.jdbc = jdbc;
        }

        void insert(Session session) {
            jdbc.sql("""
                    insert into sessions (id, owner_id, title, updated_at)
                    values (:id, :ownerId, :title, :updatedAt)
                    """)
                    .param("id", session.id())
                    .param("ownerId", session.ownerId())
                    .param("title", session.title())
                    .param("updatedAt", session.updatedAt().atOffset(ZoneOffset.UTC))
                    .update();
        }
        // endregion insert

        // region read
        Optional<Session> find(String id) {
            return jdbc.sql("select * from sessions where id = :id")
                    .param("id", id)
                    .query(Sessions::toSession)
                    .optional();
        }

        List<Session> byOwner(String ownerId) {
            return jdbc.sql("select * from sessions where owner_id = :ownerId order by id")
                    .param("ownerId", ownerId)
                    .query(Sessions::toSession)
                    .list();
        }

        /** RowMapper：一行变成一个对象。 */
        private static Session toSession(ResultSet row, int index) throws SQLException {
            return new Session(
                    row.getString("id"),
                    row.getString("owner_id"),
                    row.getString("title"),
                    row.getObject("updated_at", OffsetDateTime.class).toInstant());
        }
        // endregion read
    }

    public static void main(String[] args) {
        try (var app = SpringApplication.run(SessionTable.class, args)) {
            app.getBean(JdbcClient.class).sql("""
                    create table sessions (
                      id text primary key, owner_id text not null,
                      title text not null, updated_at timestamptz not null)
                    """).update();
            Sessions sessions = app.getBean(Sessions.class);
            Instant now = Instant.parse("2026-01-02T03:04:05Z");
            Session tricky = new Session("s1", "ada", "'); drop table sessions; --", now);
            sessions.insert(tricky);
            sessions.insert(new Session("s2", "ada", "周报", now));
            System.out.println("find(s1)     " + sessions.find("s1").orElseThrow());
            System.out.println("find(s9)     " + sessions.find("s9"));
            System.out.println("byOwner(ada) " + sessions.byOwner("ada").size() + " 个");
            try {
                sessions.insert(tricky);
            } catch (DuplicateKeyException e) {
                System.out.println("再插入 s1    " + e.getClass().getSimpleName());
                System.out.println("             " + e.getMostSpecificCause().getMessage().lines().findFirst().orElse(""));
            }
        }
    }
}
