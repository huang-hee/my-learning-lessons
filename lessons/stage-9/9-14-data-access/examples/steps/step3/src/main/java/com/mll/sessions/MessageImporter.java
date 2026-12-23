package com.mll.sessions;

// region imports
import static java.time.ZoneOffset.UTC;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.stereotype.Component;
// endregion imports

/** 导入历史消息。直接用 JDBC，把一批 insert 一起发出去。 */
@Component
public class MessageImporter {
    private final DataSource dataSource;

    public MessageImporter(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    // region import
    /** 全部写进去，或者一条也不留。 */
    public void importAll(String sessionId, List<Message> messages)
            throws SQLException {
        String sql = """
                insert into messages (id, session_id, role, content, created_at)
                values (?, ?, ?, ?, ?)
                """;
        try (Connection connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (PreparedStatement insert = connection.prepareStatement(sql)) {
                for (Message message : messages) {
                    insert.setString(1, message.id());
                    insert.setString(2, sessionId);
                    insert.setString(3, message.role());
                    insert.setString(4, message.content());
                    insert.setObject(5, message.createdAt().atOffset(UTC));
                    insert.addBatch();
                }
                insert.executeBatch();
                connection.commit();
            } catch (SQLException | RuntimeException e) {
                connection.rollback();
                throw e;
            }
        }
    }
    // endregion import
}
