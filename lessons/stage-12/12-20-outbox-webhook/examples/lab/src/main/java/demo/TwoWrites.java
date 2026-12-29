package demo;

import java.sql.SQLException;

/** 两次写入之间出事，数据库里剩下什么。 */
public final class TwoWrites {
    private static final String APPROVE = "INSERT INTO approvals VALUES ('INC-123', 'APPROVED')";
    private static final String NOTIFY = "INSERT INTO outbox (event_id, next_at) VALUES ('evt-1001', 0)";

    // #region separate
    /** 默认逐条自动提交：第一条执行完就已经存下来了。 */
    static void separate(Store store) throws SQLException {
        try (var db = store.open()) {
            Store.run(db, APPROVE);
            crash();
            Store.run(db, NOTIFY);
        }
    }
    // #endregion separate

    // #region together
    static void together(Store store) throws SQLException {
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                Store.run(db, APPROVE);
                crash();
                Store.run(db, NOTIFY);
                db.commit();
            } catch (SQLException | RuntimeException error) {
                db.rollback();
                throw error;
            }
        }
    }
    // #endregion together

    private static void crash() {
        throw new IllegalStateException("写到一半出事了");
    }

    private interface Way {
        void write(Store store) throws SQLException;
    }

    private static void show(String name, Way way) throws Exception {
        try (var store = new Store()) {
            try {
                way.write(store);
            } catch (IllegalStateException expected) {
                // 出事之后看数据库里剩下什么
            }
            System.out.println(name + "：审批 " + store.count("approvals") + " 条，待投递事件 " + store.count("outbox") + " 条");
        }
    }

    public static void main(String[] args) throws Exception {
        show("各写各的　　", TwoWrites::separate);
        show("放进一个事务", TwoWrites::together);
    }
}
