package com.mll.sessions;

import java.sql.SQLException;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.stereotype.Component;

/** 导入历史消息。直接用 JDBC，把一批 insert 一起发出去。 */
@Component
public class MessageImporter {
    private final DataSource dataSource;

    public MessageImporter(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    /** 全部写进去，或者一条也不留。 */
    public void importAll(String sessionId, List<Message> messages)
            throws SQLException {
        throw new IllegalStateException("TODO 第 1 步还没有写");
    }
}
