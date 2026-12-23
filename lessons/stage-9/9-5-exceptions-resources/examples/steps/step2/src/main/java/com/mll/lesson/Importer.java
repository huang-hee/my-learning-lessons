package com.mll.lesson;

import java.util.List;

/** 把会话文件导入数据库。 */
public final class Importer {
    private final SessionReader reader;
    private final SessionStore store;

    public Importer(SessionReader reader, SessionStore store) {
        this.reader = reader;
        this.store = store;
    }

    /** 导入一个会话，返回消息条数。写到一半失败时，已经写的部分会回滚。 */
    public int importSession(String id) {
        return 0;
    }

    /** 逐个导入，一个失败不影响其余。 */
    public List<ImportResult> importAll(List<String> ids) {
        return List.of();
    }
}
