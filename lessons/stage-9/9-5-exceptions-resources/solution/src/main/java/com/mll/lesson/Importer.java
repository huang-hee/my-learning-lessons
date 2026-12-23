package com.mll.lesson;

import java.util.ArrayList;
import java.util.List;

/** 把会话文件导入数据库。 */
public final class Importer {
    private final SessionReader reader;
    private final SessionStore store;

    public Importer(SessionReader reader, SessionStore store) {
        this.reader = reader;
        this.store = store;
    }

    // region import-session
    /** 导入一个会话，返回消息条数。写到一半失败时，已经写的部分会回滚。 */
    public int importSession(String id) {
        // 先把文件读完再开始写入：事务开着的时间越短越好
        Session session = reader.load(id);
        try (ImportBatch batch = new ImportBatch(store)) {
            batch.add(session);
            batch.commit();
            return session.messages().size();
        }
    }
    // endregion import-session

    // region import-all
    /** 逐个导入，一个失败不影响其余。 */
    public List<ImportResult> importAll(List<String> ids) {
        List<ImportResult> results = new ArrayList<>();
        for (String id : ids) {
            try {
                results.add(new ImportResult(id, importSession(id), null));
            } catch (AgentException e) {
                results.add(new ImportResult(id, 0, ErrorResponses.toBody(e)));
            }
        }
        return results;
    }
    // endregion import-all
}
